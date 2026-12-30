/**
 * Variability — what a family model admits, and whether a configuration of it is valid.
 *
 * THE PROFILE (P5: every spelling that counts is stated here, and what is not
 * read is refused with its reason, never guessed — a wrong verdict is worse
 * than "not read").
 *
 * SUPERSET OWNER. A definition or usage that directly holds a VARIATION POINT
 * and is not itself inside a variant. A variation point is a usage with
 * `variation` (SysML v2 §7.6.7), or a usage TYPED by a variation definition
 * (Annex A.12: `variation part transmission : TransmissionChoices;` takes its
 * variants from the definition). Its VARIANTS are its owned `variant` usages
 * (or the definition's); a `variant X;` reference form is named by the
 * usage it references (SysML v2 `Usage::namingFeature()`), and name resolution
 * reads `p::X` as that variant (`resolve-names.ts`). A point with both own variants and a variation
 * definition, a variant with no name, or two variants of one name make the
 * owner NOT READ.
 *
 * OPTIONALITY. No multiplicity, `[1]` or `[1..1]`: exactly one variant (P1).
 * `[0..1]`: at most one, the enumeration gaining the option of no variant. The
 * multiplicity read is the point's EFFECTIVE one: its own written spelling,
 * else the intersection of the ranges declared by the features it subsets or
 * redefines (§7.6.3); with nothing declared anywhere, exactly one — the
 * profile's rule, not §7.6.3's implicit default for attributes, items, parts and
 * ports. Any other effective multiplicity is not read, with its reason: above
 * one it would allow several variants at one point at once (a configuration
 * selects a variant for each variation, §7.6.1; several choices or per-instance
 * choices at one point are not modelled), and a bound of 0 or an empty
 * intersection admits none. The refusal names the point, the multiplicity and,
 * when it is inherited, the feature that declares it: a stated profile limit,
 * not a clause violation (§7.6.7 does not constrain a point's multiplicity).
 *
 * NESTING (P3). A point inside a variant (reached through plain members) is
 * ACTIVE only when that variant is selected; an inactive point has no
 * selection and a selection written for it is invalid. A point under a
 * multiplicity above 1 (`cylinder : Cylinder [6]` holding `diameter`) is read
 * as ONE choice shared by the instances: independent per-instance choices are
 * not modelled, and the report says so.
 *
 * A POINT WITH NO VARIANTS (A.12 `sunroof`) cannot be configured by any
 * selection: it is left OUT of the formula, reported, and every analysis of
 * that owner says it ranges over the other points.
 *
 * SELECTION CONSTRAINTS. `assert constraint` members of the owner whose body
 * is built from atoms `p == p::v` or `p == Def::v` (p a point of the owner,
 * unique by simple name, v one of its variants) combined with `and`, `or`,
 * `xor`, `implies`, `not ( … )` and parentheses. One binary operator per
 * parenthesis level (mixed precedence is refused, not guessed), `implies` not
 * chained, `not` only before parentheses. An atom is false when its point is
 * inactive. Any other atom, operator or spelling: the constraint is NOT READ,
 * with the reason. Not-read constraints widen the model: the count is then "at
 * most", dead variants, core variants and a void model stay sound (more
 * constraints only remove configurations), a "not dead"/"not core" claim is
 * not made, and a HOLDS verdict is qualified as over the constraints read.
 *
 * SELECTIONS (a CONFIGURATION is a usage that subsets or is typed by the
 * owner and redefines points in its body):
 *   - `part :>> p = X::v;`  (bound with `=`; X is the point's name or its
 *     variation definition's name) — a selection;
 *   - `part :>> p :> X::v;` (the redefinition subsets the variant) — a selection,
 *     for a reference-form variant too (`:> p::smallEngine`); subsetting the
 *     usage such a variant references (`:> smallEngine`) is not one, and its
 *     reason names the spelling that is;
 *   - everything else is NOT a selection and is refused with its reason:
 *     `default`/`:=` values (overridable), an unqualified `= v`, typing only
 *     (`: Engine4Cyl` names a type, not a variant), a subsetting of a
 *     non-variant, a `bind`. A selection that names a variant of ANOTHER point,
 *     or a name that is no variant of the point, is INVALID. Selecting a point
 *     twice is invalid. Any not-read selection withholds the verdict (the
 *     configuration might select it).
 *
 * DECISION. By exhaustive enumeration of the structural configurations (one
 * choice per active point; nested points follow their variant), each checked
 * against the constraints: exact, synchronous, with no solver to be absent or to
 * time out, and the formula is small (a family with 10^6 raw configurations is
 * refused as not established, with the cap stated). The equivalent
 * propositional formula (one boolean per point-variant; exactly one per active
 * point, at most one if optional; a variant's nested points exist only under it;
 * the constraints) is what the enumeration decides, so counts, backbones
 * (core/dead), and false-optional are the exact answers of the questions
 * AO10-AO15 (P4). Past the cap the counts, backbones and per-configuration reports stay withheld; only a
 * satisfiability question about one selection (`solveCutFamily`, used by BD6) is decided, by an exact
 * propagating search over the same constraints (a rule is synchronous, so the async z3 route is not used).
 *
 * CONNECTIONS. A connector of the owner between two ports is re-typed per configuration: an end that is a feature
 * owned directly by a point is replaced by the chosen variant's feature that redefines it, and §7.12.1 conformance
 * (portMismatches) or declared port-definition conformance decides. Newly broken connectors are
 * `variability-connection-broken` (error, exit 1); `valid` is NOT reduced, the broken configurations are listed apart.
 *
 * PER-CONFIGURATION EVALUATION AND EXPLANATION: see the section "per-configuration evaluation" below (V4) and "explanation" (V3).
 *
 * VERDICT AND EXIT CODE. `exitCode` and `verdict` follow VARIABILITY_EXIT_CODES
 * (scripts/lib/sysprose-spec.ts): 1 for a decided negative (INVALID, VIOLATED,
 * VOID), 2 for anything undecided or refused, 0 only when nothing is either. A
 * dead variant or false-optional point is a warning and does not move it.
 *
 * FALSE-OPTIONAL (AO15): an optional point that is selected in EVERY valid
 * configuration where it is active, and active in at least one.
 */
import { answerCounts, answered, answerOfConfiguration, answerOfEvaluation, answerOfEvaluationIn, answerOfFamily, type AnswerCounts, type Answered } from './answer';
import { familyReading } from './path-values';
import { asReported } from './written-text';
import { unquoteName, type ElementId, type ElementRecord, type Model } from '@core/index';
import { unreadCall } from './calculation-calls';
import { resolveFullName } from './bind';
import { partsOf, tokensOf, WORDS } from './expression-tokens';
import { assertedOfFeatures, assertedOutside, isAssertion, readsSelected, type Asserted, type Points } from './family-assertions';
import { effectiveFeatures, effectiveNameOf, generalizationsOf, redefinedClosure } from './inheritance';
import { isKindOf } from './metaclasses';
import { reachReport, stateMachinesIn, whyWait } from './mc/explore';
import { BETWEEN_OPEN, EVENT_BETWEEN } from './mc/publishable';
import { WAIT_SENTENCE } from './mc/waits';
import { machineRegion } from './mc/config';
import { connectorEndsOf, payloadOf } from './connectors';
import { asSelected, exactOf, featureIn, readPath, valueOf, type InstanceRead } from './instance-read';
import { bodySays, isOfKind, isType, promisesIn, type WrittenPromise } from './promises';
import { clausesSaidBy, type Said } from './requirement-clauses';
import { plainReadingFault, type UnitScale } from './relations';
import { readText, type Quantity } from './units-eval';
import { evaluate, exprRefusal, parseExpr } from './expr';
import { parseRelationBody, substituteLiterals } from './unit-literals';
import { DIMENSIONLESS, resolveUnit } from './units';
import { declaredDefinitions, definitionsConform, directedFeaturesOf, directionSeen, mismatchFeatureText, payloadDefinition, portItemsOf, portMismatches } from './port-conformance';

/** Diagnostic codes of this module (catalogued by the integrator). */
export const VARIABILITY_CODES = {
  invalidSelection: 'verification/variability-invalid-selection',
  constraintViolated: 'verification/variability-constraint-violated',
  partial: 'verification/variability-partial-configuration',
  selectionNotRead: 'verification/variability-selection-not-read',
  constraintNotRead: 'verification/variability-constraint-not-read',
  ownerNotRead: 'verification/variability-owner-not-read',
  flowNotRead: 'verification/variability-flow-not-read',
  noVariants: 'verification/variability-no-variants',
  void: 'verification/variability-void',
  deadVariant: 'verification/variability-dead-variant',
  falseOptional: 'verification/variability-false-optional',
  redundantConstraint: 'verification/variability-redundant-constraint',
  notEstablished: 'verification/variability-not-established',
  family: 'verification/variability-family',
  connectionBroken: 'verification/variability-connection-broken',
  configurationViolates: 'verification/variability-configuration-violates',
  behaviour: 'verification/variability-behaviour',
  behaviourDead: 'verification/variability-behaviour-dead',
} as const;

/** The most structural configurations enumerated before the analyses are withheld. */
export const VARIABILITY_CAP = 1_000_000;

export type VariabilitySeverity = 'error' | 'warning' | 'info';

export interface VariabilityDiagnostic {
  code: string;
  severity: VariabilitySeverity;
  message: string;
  elementId?: string;
}

export interface VariabilityVariant {
  key: string;
  name: string;
  /** The feature a reference-form variant (`variant X;`) references, by id. */
  referenced?: string;
}

export interface VariabilityPoint {
  id: string;
  name: string;
  qualifiedName: string;
  optional: boolean;
  /** Read from the point's variation definition rather than owned variants. */
  viaDefinition: string | null;
  variants: VariabilityVariant[];
  /** The variant (`key`) that activates this point, or null when always active. */
  activatedBy: string | null;
  /** Under a feature of multiplicity above 1: read as one shared choice. */
  sharedAcrossInstances: boolean;
  /** No variants: left out of the formula. */
  configurable: boolean;
}

export interface ConstraintRow {
  id: string;
  /** It stands in a definition the family uses, and `text` is what it says of the family's features. */
  asserted?: true;
  name: string;
  text: string;
  /** The words of the file, where `text` is what they are read as. */
  written?: string;
  read: boolean;
  /** Not read for a selection, and evaluated with the values of the selected variants: it is decided in every valid configuration. */
  decided?: true;
  reason?: string;
}

export interface FamilyAnalysis {
  established: boolean;
  /** Why not, when not established. */
  reason?: string;
  structural: number;
  valid: number;
  /** true when the count is exact; false = "at most" (constraints not read). */
  exact: boolean;
  void: boolean;
  core: string[];
  dead: string[];
  falseOptional: string[];
  /** Points left out of the formula (no variants). */
  excludedPoints: string[];
  /** The valid configurations, as `point = variant` lists (only when few). */
  configurations: string[][];
  /**
   * Valid configurations (they satisfy the structure and the constraints read) in which a connector of the owner
   * is ill-typed once the chosen variants' redefined ports replace the superset's. `valid` still counts them
   * (it answers the constraint question); they are listed here and make the verdict a decided negative.
   */
  connectionBroken: ConnectionBreak[];
  /** When void: a minimal set of the read constraints that conflict (empty: the structure alone), null when not computed. */
  voidCore: string[] | null;
  /** Read constraints whose removal leaves the set of valid configurations unchanged (V3), in text order; empty unless the family is exactly analysed. */
  redundant: string[];
  /** Dead variants with a minimal set of the read constraints that kills each, when computed. */
  deadWhy: Array<{ variant: string; killedBy: string[] }>;
}

/** One constraint or requirement evaluated in one configuration, with the selected variant's values visible. */
export interface ConfigurationEvaluation {
  configuration: string;
  word: 'HOLDS' | 'VIOLATED' | 'UNDECIDED';
  /** The values read (`eng.mass = 400`), or why none could be. */
  values: string[];
  reason?: string;
}

/** A constraint of the owner, or a requirement satisfied by a part on a path through a point, over every configuration. */
export interface FamilyEvaluation {
  kind: 'constraint' | 'requirement';
  id: string;
  name: string;
  text: string;
  /** The words of the file, where `text` is what they are read as. */
  written?: string;
  /** holds only when EVERY enumerated configuration holds; never while one is undecided. */
  verdict: 'holds' | 'violated' | 'undecided';
  holds: number;
  violated: number;
  undecided: number;
  /** 'exact: all N enumerated' or 'undecided: K of N enumerated'. */
  coverage: string;
  /** Violated and undecided configurations (at most 50 of each); a holding one is counted only. */
  items: ConfigurationEvaluation[];
  /** True when each violating configuration may be excluded by another constraint, one that is not decided there: no error is raised. */
  qualified: boolean;
  /** The one configuration it is asked in, by id, where it is no matter of the others. */
  configurationId?: string;
}

export interface ConnectionBreak {
  /** The configuration as `point = variant` text (family) or its name (a configuration usage). */
  configuration: string;
  connector: string;
  why: string;
  /** `flow` for an item flow whose end the selected variant changes; absent for a connection. */
  kind?: 'flow';
}

export type SelectionStatus = 'valid' | 'invalid' | 'not-read';

export interface SelectionRow {
  point: string | null;
  text: string;
  status: SelectionStatus;
  reason: string;
}

export type ConfigurationStatus =
  | 'invalid'
  | 'not-evaluated'
  | 'partial'
  | 'holds'
  | 'holds-over-read-constraints'
  | 'violated';

export interface ConfigurationReport {
  id: string;
  name: string;
  selections: SelectionRow[];
  status: ConfigurationStatus;
  missing: string[];
  completes?: boolean;
  completion?: string[];
  forced?: string[];
  violated?: string[];
  /** The ids of the violated constraints (names may repeat: `<anonymous>`). */
  violatedIds?: string[];
  blockedBy?: string[];
  /** Connectors of the owner that are ill-typed under this (complete) selection. */
  connectionBroken?: ConnectionBreak[];
  /** What the constraints and requirements that are evaluated say with this configuration's own values, which may replace a default of the family. */
  evaluated?: { kind: FamilyEvaluation['kind']; id: string; name: string; word: ConfigurationEvaluation['word']; values: string[]; reason?: string }[];
  note?: string;
}

export interface OwnerReport {
  id: string;
  name: string;
  status: 'read' | 'not-read';
  reasons: string[];
  points: VariabilityPoint[];
  constraints: ConstraintRow[];
  /**
   * Constraints over one of this owner's points written OUTSIDE the owner's own body: not read, each with its
   * placement and reason. A configuration-body one withholds that configuration's verdict; the other four make
   * the family count an upper bound. Never enters `constraints` (the rows the formula is built from).
   */
  displaced: DisplacedConstraint[];
  analysis: FamilyAnalysis | null;
  configurations: ConfigurationReport[];
  /** Per-configuration evaluation of the owner's attribute constraints and of the requirements satisfied through a point (V4). */
  evaluations: FamilyEvaluation[];
  /** State machines per configuration (V6). */
  behaviour: OwnerBehaviour;
}

/**
 * A constraint that names one of the owner's points but is written outside the owner's own body, so this
 * profile does not read it: where it is written (the placement), what that placement costs (one configuration's
 * verdict, or an upper bound over the family), and the reason sentence. SysML v2 §7.6.7 and informative Annex
 * A.12 carry no placement rule; reading only the owner's direct `assert` members is this profile's limit, not
 * a clause violation.
 */
export interface DisplacedConstraint {
  id: string;
  name: string;
  text: string;
  /** The words of the file, where `text` is what they are read as. */
  written?: string;
  reason: string;
  placement: 'configuration-body' | 'variant-body' | 'enclosing-element' | 'nested-element' | 'require-assume';
  /** `configuration`: it withholds that configuration's verdict; `family`: it makes the family count an upper bound. */
  scope: 'configuration' | 'family';
  /** The configuration whose verdict the clause withholds (configuration-body only). */
  configurationId?: string;
  /** The enclosing or nested element the clause is written in, for the reason text. */
  holder?: string;
}

/** One state machine and where it exists: in every configuration (`variants` empty) or only where one of the variants is selected. */
export interface MachineBehaviour {
  machine: string;
  /** Variants (by name) whose selection brings the machine in; empty = the same machine in every configuration. */
  variants: string[];
  /**
   * No variant brings the machine, yet a variant below changes behaviour the analysis does not read per
   * configuration: analysed on the superset only. The ONE field the diagnostic and the CLI phrase both read.
   */
  supersetOnly: boolean;
  /** Configurations that have it / enumerated configurations (null = not enumerated). */
  presentIn: number | null;
  total: number | null;
  /** The walk was exhaustive; false = no claim of absence or reachability is made. */
  conclusive: boolean;
  why?: string;
  unreachable: string[];
  dead: string[];
  /** Per-configuration readings of a machine the selection changes (V6 follow-up): one row per distinct reading. */
  readings?: Array<{ label: string; count: number | null; conclusive: boolean; why?: string; unreachable: string[]; dead: string[] }>;
}

export interface OwnerBehaviour {
  machines: MachineBehaviour[];
  /** Variants that add, remove or redefine states or transitions in a way not read per configuration: behaviour analysed on the superset only. */
  supersetOnly: Array<{ variant: string; why: string }>;
  /** Variation state points no state machine holds, by point name in `f.points` order: no reachability is claimed. */
  noMachine: string[];
}

export interface VariabilityVerdictCounts {
  /** Configurations whose selection constraints HOLD (all read). */
  holds: number;
  /** Decided negatives: an INVALID selection, a VIOLATED constraint, a VOID family. */
  invalid: number;
  violated: number;
  /** Configurations (family or usage) in which a connector breaks under the chosen variants. */
  connectionBroken: number;
  voidFamilies: number;
  /** Families in which a constraint or requirement is VIOLATED by a configuration (decided negative). */
  configurationViolated: number;
  /** Undecided: PARTIAL, not evaluated, holds only over read constraints, constraints/owners not read, families not established. */
  undecided: number;
}

export interface VariabilityReport {
  owners: OwnerReport[];
  diagnostics: VariabilityDiagnostic[];
  summary: { errors: number; warnings: number; infos: number };
  cap: number;
  /** The figures the exit code is computed from (see VARIABILITY_EXIT_CODES in scripts/lib/sysprose-spec.ts). */
  verdict: VariabilityVerdictCounts;
  /** 0 every configuration holds and every family is satisfiable, nothing refused; 1 a decided negative; 2 anything undecided or nothing to read. */
  exitCode: 0 | 1 | 2;
}

/* ───────────────────────────── model helpers ───────────────────────────── */

const isUsage = (e: ElementRecord): boolean => e.eClass.endsWith('Usage');
const isDefinition = (e: ElementRecord): boolean => e.eClass.endsWith('Definition');

function members(model: Model, id: string): ElementRecord[] {
  return model.children(id).filter((c) => isUsage(c) || isDefinition(c));
}
function rels(model: Model, id: string, eClass: string): ElementRecord[] {
  return model.children(id).filter((c) => c.eClass === eClass);
}
function targets(model: Model, id: string, eClass: string): ElementRecord[] {
  const out: ElementRecord[] = [];
  for (const r of rels(model, id, eClass)) {
    for (const t of r.target ?? []) {
      const e = model.get(t);
      if (e) out.push(e);
    }
  }
  return out;
}
const isRedefinition = (model: Model, e: ElementRecord): boolean => rels(model, e.id, 'Redefinition').length > 0;
const isVariantUsage = (e: ElementRecord): boolean => e.attrs.isVariant === true && isUsage(e);
const isLibrary = (e: ElementRecord): boolean => e.attrs.isLibrary === true;

function variationDefsOf(model: Model, e: ElementRecord): ElementRecord[] {
  return targets(model, e.id, 'FeatureTyping').filter((t) => t.attrs.isVariation === true && isDefinition(t));
}
function isPointUsage(model: Model, e: ElementRecord): boolean {
  if (!isUsage(e) || isVariantUsage(e) || isRedefinition(model, e)) return false;
  return e.attrs.isVariation === true || variationDefsOf(model, e).length > 0;
}
function insideVariant(model: Model, e: ElementRecord): boolean {
  let o = e.ownerId !== null ? model.get(e.ownerId) : undefined;
  while (o) {
    if (isVariantUsage(o)) return true;
    o = o.ownerId !== null ? model.get(o.ownerId) : undefined;
  }
  return false;
}
// SysML v2 `Usage::namingFeature()`: a variant is named by the feature its
// ownedReferenceSubsetting references (`variant X;`), any other usage by its
// first redefinition (KerML `Feature::namingFeature()`). A plain subsetting
// names nothing: an unnamed `variant part :> X;` has no name.
function nameOf(model: Model, e: ElementRecord): string | null {
  if (e.declaredName) return e.declaredName;
  const t = targets(model, e.id, isVariantUsage(e) ? 'ReferenceSubsetting' : 'Redefinition')[0];
  return t?.declaredName ?? null;
}
function multiplicityOf(e: ElementRecord): string | null {
  const m = e.attrs.multiplicity;
  return typeof m === 'string' ? m.replace(/\s+/g, '') : null;
}

/* ────────────────────────── effective multiplicity ─────────────────────── */

/*
 * A point selects one variant when its EFFECTIVE multiplicity is exactly one (none written, `[1]`, `[1..1]`)
 * or at most one (`[0..1]`, the enumeration gaining the option of no variant). The value is the point's own
 * written spelling when there is one, else the intersection of the ranges declared by the features it
 * Subsets or Redefines (SysML v2 §7.6.3: a usage that declares no multiplicity inherits the one it subsets),
 * so `engines : Engine [2]` under `variation part e :> engines` makes `e` admit two although `e` writes
 * nothing. With nothing declared anywhere the profile reads exactly one — its own rule, NOT §7.6.3's
 * implicit `[1..1]` default, which the standard gives to attributes, items, parts and ports only, so a point
 * of another kind declares nothing and inherits nothing.
 *
 * Any other effective multiplicity is refused, never guessed. Above one it would allow several variants at
 * one point at once, and a configuration selects a variant for each variation (§7.6.1): several choices and
 * per-instance choices at one point are not modelled, and `[2]` with exactly two variants is not read as
 * "both" — the variants are alternatives of one point. An upper bound of 0 or an empty intersection admits
 * no variant at all. A non-literal bound is refused rather than assumed. The refusal names the point, the
 * multiplicity and, when it is inherited, the feature that declares it: a stated profile limit, not a clause
 * violation (§7.6.7 does not constrain a point's multiplicity).
 */

interface MultiplicityBounds {
  lo: number;
  hi: number;
}

/** A multiplicity declared on a feature the point's Subsetting/Redefinition chain reaches. */
interface DeclaredRange {
  /** The spelling as written, normalised: `2`, `1..1`, `0..*`. */
  text: string;
  bounds: MultiplicityBounds | 'unreadable' | 'empty';
  /** The feature that declares it, for `(inherited from …)`. */
  feature: ElementRecord;
}

/** An element's effective multiplicity and where it came from. */
interface EffectiveMultiplicity {
  /** The multiplicity the element declares itself, normalised; `null` when it declares none. */
  written: string | null;
  /** The ranges its Subsetting/Redefinition targets reach, breadth-first and in declaration order. */
  declared: DeclaredRange[];
  /** Its own range, else the intersection of the declared ones; `undefined` when nothing is declared. */
  bounds: MultiplicityBounds | 'unreadable' | 'empty' | undefined;
}

/** The most Subsetting/Redefinition hops one multiplicity read follows. */
const MULTIPLICITY_CHAIN_HOPS = 32;

/**
 * The bounds `m` states: `1`, `1..1`, `0..1`, `2..4`, `k..*`, `*`. `undefined` when nothing is written,
 * `'unreadable'` for a non-literal or malformed bound, `'empty'` when the lower bound is above the upper.
 */
export function multiplicityBounds(m: string | null): MultiplicityBounds | 'unreadable' | 'empty' | undefined {
  if (m === null) return undefined;
  const bound = (part: string): number | null => (part === '*' ? Infinity : /^\d+$/.test(part) ? Number(part) : null);
  if (m === '*') return { lo: 0, hi: Infinity };
  const range = /^(\d+|\*)\.\.(\d+|\*)$/.exec(m);
  const lo = range === null ? bound(m) : bound(range[1]);
  const hi = range === null ? bound(m) : bound(range[2]);
  if (lo === null || hi === null) return 'unreadable';
  return lo > hi ? 'empty' : { lo, hi };
}

/**
 * The ranges declared on the features `e` Subsets or Redefines, breadth-first and in declaration order:
 * a target that declares no multiplicity contributes nothing while its own targets are still visited, the
 * visited set makes a cycle safe, and the walk stops after {@link MULTIPLICITY_CHAIN_HOPS} hops. `memo` keeps
 * the specialization targets one lookup per feature for a whole owner extraction.
 */
function declaredRangeChain(model: Model, e: ElementRecord, seen: Set<string>, memo: Map<string, ElementRecord[]>): DeclaredRange[] {
  const out: DeclaredRange[] = [];
  let frontier: ElementRecord[] = [e];
  for (let hop = 0; hop < MULTIPLICITY_CHAIN_HOPS && frontier.length > 0; hop++) {
    const next: ElementRecord[] = [];
    for (const f of frontier) {
      let reached = memo.get(f.id);
      if (reached === undefined) {
        reached = [...targets(model, f.id, 'Subsetting'), ...targets(model, f.id, 'Redefinition')];
        memo.set(f.id, reached);
      }
      for (const t of reached) {
        if (seen.has(t.id)) continue;
        seen.add(t.id);
        const text = multiplicityOf(t);
        if (text !== null) out.push({ text, bounds: multiplicityBounds(text)!, feature: t });
        next.push(t);
      }
    }
    frontier = next;
  }
  return out;
}

/**
 * The effective multiplicity of `e`: the spelling it writes itself wins, else the intersection of the
 * declared ranges the chain reaches. Nothing written anywhere is `undefined` (exactly one by the profile's
 * rule); a non-literal range and an empty intersection are refused rather than read as a count.
 */
function effectiveMultiplicityOf(model: Model, e: ElementRecord, memo?: Map<string, ElementRecord[]>): EffectiveMultiplicity {
  const written = multiplicityOf(e);
  if (written !== null) return { written, declared: [], bounds: multiplicityBounds(written) };
  const declared = declaredRangeChain(model, e, new Set<string>([e.id]), memo ?? new Map());
  if (declared.length === 0) return { written, declared, bounds: undefined };
  let lo = -Infinity;
  let hi = Infinity;
  let unreadable = false;
  for (const r of declared) {
    if (r.bounds === 'unreadable' || r.bounds === 'empty') {
      unreadable = true;
      continue;
    }
    lo = Math.max(lo, r.bounds.lo);
    hi = Math.min(hi, r.bounds.hi);
  }
  const bounds: EffectiveMultiplicity['bounds'] = unreadable ? 'unreadable' : lo > hi ? 'empty' : { lo, hi };
  return { written, declared, bounds };
}

/** Would this effective multiplicity admit several choices at one point? */
const admitsSeveral = (b: EffectiveMultiplicity['bounds']): boolean => typeof b === 'object' && (b.hi > 1 || b.hi === Infinity);

/** The declared range that makes an inherited multiplicity unreadable, to name it in the refusal. */
function unreadableRange(m: EffectiveMultiplicity): DeclaredRange | undefined {
  return m.declared.find((r) => r.bounds === 'unreadable' || r.bounds === 'empty');
}

/** The spelling a refusal prints: the element's own, or — inherited — the single range's or the intersection's. */
function refusalText(m: EffectiveMultiplicity): string {
  if (m.written !== null) return m.written;
  if (m.declared.length === 1) return m.declared[0].text;
  const b = m.bounds;
  if (typeof b !== 'object') return m.declared[0].text;
  return b.lo === b.hi ? `${b.lo}` : `${b.lo}..${b.hi === Infinity ? '*' : b.hi}`;
}

/** The feature whose declared range the effective bound comes from, for `(inherited from …)`. */
function inheritedFeature(m: EffectiveMultiplicity): ElementRecord | undefined {
  if (m.written !== null || m.declared.length === 0) return undefined;
  const b = m.bounds;
  if (typeof b !== 'object') return m.declared[0].feature;
  return (m.declared.find((r) => typeof r.bounds === 'object' && r.bounds.hi === b.hi) ?? m.declared[0]).feature;
}

/* ─────────────────────────────── extraction ────────────────────────────── */

interface Owned {
  points: VariabilityPoint[];
  reasons: string[];
}

function extractPoints(model: Model, owner: ElementRecord): Owned {
  const points: VariabilityPoint[] = [];
  const reasons: string[] = [];
  /** The specialization-target lookup, kept for the whole extraction so a chain is walked once per feature. */
  const multMemo = new Map<string, ElementRecord[]>();

  const addPoint = (e: ElementRecord, activatedBy: string | null, shared: boolean): void => {
    const name = nameOf(model, e) ?? '<anonymous>';
    const defs = variationDefsOf(model, e);
    const own = members(model, e.id).filter(isVariantUsage);
    const q = model.qualifiedName(e.id) || name;
    if (own.length > 0 && defs.length > 0) {
      reasons.push(`${q}: owns variants AND is typed by a variation definition (${defs.map((d) => d.declaredName).join(', ')}); which variants apply is not defined here`);
      return;
    }
    if (e.attrs.isVariation !== true && own.length > 0) {
      reasons.push(`${q}: owns variants but is not a variation`);
      return;
    }
    const eff = effectiveMultiplicityOf(model, e, multMemo);
    let optional = false;
    if (eff.bounds === 'unreadable' || (eff.bounds === 'empty' && eff.written !== null)) {
      reasons.push(`${q}: multiplicity [${eff.written ?? unreadableRange(eff)!.text}] is not a multiplicity this profile reads (none, [1], [1..1] and [0..1])`);
      return;
    }
    if (eff.bounds === 'empty') {
      reasons.push(`${q}: the inherited multiplicities intersect to no count (${eff.declared.map((r) => `[${r.text}]`).join(' over ')}): no variant can be selected; only none, [1], [1..1] and [0..1] are read`);
      return;
    }
    if (eff.bounds !== undefined && admitsSeveral(eff.bounds)) {
      const from = inheritedFeature(eff);
      reasons.push(`${q}: multiplicity [${refusalText(eff)}] on a variation point would allow several variants at once; only none, [1], [1..1] and [0..1] are read${from === undefined ? '' : ` (inherited from ${model.qualifiedName(from.id) || from.declaredName || from.id})`}`);
      return;
    }
    if (eff.bounds !== undefined && eff.bounds.hi === 0) {
      const from = inheritedFeature(eff);
      reasons.push(`${q}: multiplicity [${refusalText(eff)}] on a variation point admits no variant, so no configuration can select one; only none, [1], [1..1] and [0..1] are read${from === undefined ? '' : ` (inherited from ${model.qualifiedName(from.id) || from.declaredName || from.id})`}`);
      return;
    }
    if (eff.bounds !== undefined && eff.bounds.lo === 0 && eff.bounds.hi === 1) optional = true;
    const source = own.length > 0 ? own : defs.flatMap((d) => members(model, d.id).filter(isVariantUsage));
    const variants: VariabilityVariant[] = [];
    const seen = new Set<string>();
    const nested: Array<{ el: ElementRecord; key: string }> = [];
    for (const v of source) {
      const vn = nameOf(model, v);
      if (vn === null) {
        reasons.push(`${q}: a variant has no name and references no named usage`);
        return;
      }
      if (seen.has(vn)) {
        reasons.push(`${q}: two variants are named \`${vn}\``);
        return;
      }
      seen.add(vn);
      const key = `${e.id}/${v.id}`;
      const ref = v.declaredName ? undefined : targets(model, v.id, 'ReferenceSubsetting')[0]?.id;
      variants.push(ref === undefined ? { key, name: vn } : { key, name: vn, referenced: ref });
      nested.push({ el: v, key });
    }
    // A variant's type or the usage it references may carry its own points or redefine features (a nested
    // variation, a re-typed port): it inherits them (§7.6.2), and this reading takes only what is written inside
    // the variant, so the same model would be judged differently by where it is written.
    for (const v of source) {
      const carriers = [
        ...targets(model, v.id, 'FeatureTyping').filter((t) => !isLibrary(t)),
        ...targets(model, v.id, 'ReferenceSubsetting').filter((t) => !isLibrary(t)),
      ];
      for (const t of carriers) {
        const inherited = [t, ...generalizationsOf(model, t.id).filter((g) => !isLibrary(g))].flatMap((x) => members(model, x.id));
        // Machines and values a variant's type redefines are read per configuration; a nested point and a re-typed port
        // (which the connection and flow checks read from the variant's own body) are not.
        const carried = inherited.find((c) => isUsage(c) && (isPointUsage(model, c) || c.attrs.isVariation === true || (c.eClass === 'PortUsage' && isRedefinition(model, c))));
        if (carried !== undefined) {
          reasons.push(`${q}: the variant ${nameOf(model, v) ?? '<anonymous>'} inherits ${model.qualifiedName(carried.id) || carried.declaredName || 'a feature'} from ${model.qualifiedName(t.id) || t.declaredName} (SysML v2 §7.6.2), and this profile reads only what is written inside a variant`);
          return;
        }
      }
    }
    const point: VariabilityPoint = {
      id: e.id,
      name,
      qualifiedName: q,
      optional,
      viaDefinition: own.length === 0 && defs.length > 0 ? defs.map((d) => d.declaredName).join(', ') : null,
      variants,
      activatedBy,
      sharedAcrossInstances: shared,
      configurable: variants.length > 0,
    };
    if (point.viaDefinition !== null) defQualifiedNames.set(point, defs.map((d) => model.qualifiedName(d.id) || d.declaredName || ''));
    points.push(point);
    for (const n of nested) walk(n.el, n.key, shared);
  };

  const walk = (el: ElementRecord, activatedBy: string | null, shared: boolean): void => {
    for (const c of members(model, el.id)) {
      if (!isUsage(c)) continue;
      if (isVariantUsage(c)) continue;
      if (isPointUsage(model, c)) {
        addPoint(c, activatedBy, shared);
        continue;
      }
      walk(c, activatedBy, shared || admitsSeveral(effectiveMultiplicityOf(model, c, multMemo).bounds));
    }
  };

  // The owner's own members are points directly; plain members that hold points
  // are owners of their own (not part of this owner's formula) EXCEPT through variants.
  for (const c of members(model, owner.id)) {
    if (isPointUsage(model, c)) addPoint(c, null, false);
  }
  return { points, reasons };
}

/* ──────────────────────────── selection constraints ─────────────────────── */

type Ast =
  | { k: 'atom'; point: string; variant: string }
  | { k: 'not'; a: Ast }
  | { k: 'op'; op: 'and' | 'or' | 'xor' | 'implies'; args: Ast[] };

type RawAst =
  | { k: 'atom'; lhs: string; rhs: string }
  | { k: 'not'; a: RawAst }
  | { k: 'op'; op: 'and' | 'or' | 'xor' | 'implies'; args: RawAst[] };

class Refuse extends Error {}

function tokenize(text: string): string[] {
  const out: string[] = [];
  const re = /\s+|==|!=|\(|\)|[A-Za-z_]\w*(?:::[A-Za-z_]\w*)*|[\s\S]/y;
  let m: RegExpExecArray | null;
  while (re.lastIndex < text.length && (m = re.exec(text)) !== null) {
    if (/^\s+$/.test(m[0])) continue;
    out.push(m[0]);
  }
  return out;
}

const NAME = /^[A-Za-z_]\w*(::\w+)*$/;

function parseConstraint(text: string): RawAst {
  const toks = tokenize(text);
  let i = 0;
  const OPS = new Set(['and', 'or', 'xor', 'implies']);
  const peek = (): string | undefined => toks[i];
  const expr = (): RawAst => {
    const first = term();
    let op: string | undefined;
    const args = [first];
    while (peek() !== undefined && OPS.has(peek()!)) {
      const o = toks[i++];
      if (op !== undefined && op !== o) {
        throw new Refuse(`mixes \`${op}\` and \`${o}\` without parentheses; precedence is not guessed`);
      }
      op = o;
      args.push(term());
    }
    if (op === undefined) return first;
    if (op === 'implies' && args.length > 2) throw new Refuse('chains `implies` without parentheses');
    return { k: 'op', op: op as 'and', args };
  };
  const term = (): RawAst => {
    const t = peek();
    if (t === undefined) throw new Refuse('ends where an operand was expected');
    if (t === 'not') {
      i++;
      if (peek() !== '(') throw new Refuse('uses `not` before something other than a parenthesis');
      i++;
      const a = expr();
      if (peek() !== ')') throw new Refuse('has an unclosed parenthesis');
      i++;
      return { k: 'not', a };
    }
    if (t === '(') {
      i++;
      const a = expr();
      if (peek() !== ')') throw new Refuse('has an unclosed parenthesis');
      i++;
      return a;
    }
    if (NAME.test(t) && !OPS.has(t)) {
      i++;
      if (peek() === '==') {
        i++;
        const r = toks[i++];
        if (r === undefined || !NAME.test(r)) throw new Refuse(`has \`${t} ==\` followed by something that is not a name`);
        return { k: 'atom', lhs: t, rhs: r };
      }
      throw new Refuse(`has the operand \`${t}\`, which is not a comparison \`point == point::variant\``);
    }
    throw new Refuse(`contains \`${t}\`, which is outside the supported shape (\`==\`, and, or, xor, implies, not ( ), parentheses)`);
  };
  const ast = expr();
  if (i < toks.length) throw new Refuse(`has \`${toks[i]}\` where an operator was expected`);
  return ast;
}

/** The qualified names of a point's variation definitions, kept beside the point (not in its report shape). */
const defQualifiedNames = new WeakMap<VariabilityPoint, string[]>();
// A qualifier names the point's own variation definition: its simple name, or a qualified name that is a `::`-suffix
// of the definition's qualified name. `B::TC::man` does not name a variant of `A::TC` (§8.3.6.2: the variants of a
// definition are its own variant memberships), however the last segment reads.
const qualifierNames = (p: VariabilityPoint, prefix: string): boolean => {
  if (prefix === p.name) return true;
  if (p.viaDefinition === null) return false;
  const qns = defQualifiedNames.get(p);
  return p.viaDefinition.split(', ').some((d, i) => {
    if (d === prefix) return true;
    const qn = qns?.[i];
    return qn === undefined ? false : qn === prefix || qn.endsWith(`::${prefix}`);
  });
};

function resolveAst(raw: RawAst, points: VariabilityPoint[]): Ast {
  if (raw.k === 'not') return { k: 'not', a: resolveAst(raw.a, points) };
  if (raw.k === 'op') return { k: 'op', op: raw.op, args: raw.args.map((a) => resolveAst(a, points)) };
  const { lhs, rhs } = raw;
  if (lhs.includes('::')) throw new Refuse(`compares the qualified path \`${lhs}\`; only a point's simple name is read`);
  const cands = points.filter((p) => p.name === lhs);
  if (cands.length === 0) throw new Refuse(`compares \`${lhs}\`, which is not a variation point of this owner`);
  if (cands.length > 1) throw new Refuse(`compares \`${lhs}\`, which names ${cands.length} points of this owner`);
  const p = cands[0];
  const parts = rhs.split('::');
  const v = parts[parts.length - 1];
  const prefix = parts.slice(0, -1).join('::');
  if (prefix === '') throw new Refuse(`compares \`${lhs}\` to the unqualified \`${rhs}\`; write \`${p.name}::${rhs}\``);
  if (!qualifierNames(p, prefix)) throw new Refuse(`compares \`${lhs}\` to \`${rhs}\`, whose qualifier \`${prefix}\` is neither the point nor its variation definition`);
  const variant = p.variants.find((x) => x.name === v);
  if (!variant) throw new Refuse(`compares \`${lhs}\` to \`${rhs}\`, but \`${v}\` is not a variant of ${p.name} (${p.variants.map((x) => x.name).join(', ') || 'none'})`);
  return { k: 'atom', point: p.id, variant: variant.key };
}

type Sel = Map<string, string | null>;

function evalAst(a: Ast, sel: Sel): boolean {
  if (a.k === 'atom') return sel.get(a.point) === a.variant;
  if (a.k === 'not') return !evalAst(a.a, sel);
  const vs = a.args.map((x) => evalAst(x, sel));
  switch (a.op) {
    case 'and':
      return vs.every(Boolean);
    case 'or':
      return vs.some(Boolean);
    case 'xor':
      return vs.filter(Boolean).length % 2 === 1;
    case 'implies':
      return !vs[0] || vs[1];
  }
}

/* ─────────────────────────────── enumeration ───────────────────────────── */

class CapExceeded extends Error {}

/** Every structural configuration: one choice per active configurable point. */
function enumerate(points: VariabilityPoint[], visit: (sel: Sel) => void): number {
  const ps = points.filter((p) => p.configurable);
  const sel: Sel = new Map();
  const chosen = new Set<string>();
  let leaves = 0;
  const go = (i: number): void => {
    if (i === ps.length) {
      if (++leaves > VARIABILITY_CAP) throw new CapExceeded();
      visit(sel);
      return;
    }
    const p = ps[i];
    const active = p.activatedBy === null || chosen.has(p.activatedBy);
    if (!active) {
      sel.set(p.id, null);
      go(i + 1);
      return;
    }
    for (const v of p.variants) {
      sel.set(p.id, v.key);
      chosen.add(v.key);
      go(i + 1);
      chosen.delete(v.key);
    }
    if (p.optional) {
      sel.set(p.id, null);
      go(i + 1);
    }
  };
  go(0);
  return leaves;
}

/* ─────────────────────────────── the analysis ──────────────────────────── */

const vname = (points: VariabilityPoint[], key: string): string => {
  for (const p of points) {
    const v = p.variants.find((x) => x.key === key);
    if (v) return `${p.name}::${v.name}`;
  }
  return key;
};
const selText = (points: VariabilityPoint[], sel: Sel): string[] =>
  points.filter((p) => sel.get(p.id)).map((p) => `${p.name} = ${vname(points, sel.get(p.id)!)}`);

interface Formula {
  points: VariabilityPoint[];
  read: Array<{ row: ConstraintRow; ast: Ast }>;
  unread: number;
  valid: Sel[] | null; // null = not established
  structural: number;
  capReason?: string;
}

/* ───────────────── satisfiability past the cap (exact, bounded) ───────────────── */

type Tri = boolean | null;
/** Three-valued evaluation: an atom of an unassigned point is unknown. */
function triEval(a: Ast, sel: Sel): Tri {
  if (a.k === 'atom') {
    if (!sel.has(a.point)) return null;
    return sel.get(a.point) === a.variant;
  }
  if (a.k === 'not') {
    const v = triEval(a.a, sel);
    return v === null ? null : !v;
  }
  const vs = a.args.map((x) => triEval(x, sel));
  switch (a.op) {
    case 'and':
      return vs.some((v) => v === false) ? false : vs.every((v) => v === true) ? true : null;
    case 'or':
      return vs.some((v) => v === true) ? true : vs.every((v) => v === false) ? false : null;
    case 'xor':
      return vs.some((v) => v === null) ? null : vs.filter(Boolean).length % 2 === 1;
    case 'implies':
      if (vs[0] === false || vs[1] === true) return true;
      return vs[0] === true && vs[1] === false ? false : null;
  }
}

/** The most search nodes one satisfiability question may use before it answers `unknown`. */
export const SOLVE_BUDGET = 400_000;

/**
 * Is there a structural configuration (one choice per active configurable point, as `enumerate` makes them) that
 * holds every constraint read and the extra formula `extra`? Exact: `sat` with a witness selection, `unsat` when the
 * search space is exhausted, `unknown` when SOLVE_BUDGET nodes are spent (never a claim).
 */
function solveSel(points: VariabilityPoint[], read: Formula['read'], extra: Ast | null): { status: 'sat'; sel: Sel } | { status: 'unsat' | 'unknown' } {
  const ps = points.filter((p) => p.configurable);
  const asts = [...read.map((c) => c.ast), ...(extra ? [extra] : [])];
  const sel: Sel = new Map();
  const chosen = new Set<string>();
  let nodes = 0;
  let over = false;
  const consistent = (): boolean => asts.every((a) => triEval(a, sel) !== false);
  const go = (i: number): Sel | null => {
    if (over) return null;
    if (++nodes > SOLVE_BUDGET) {
      over = true;
      return null;
    }
    if (!consistent()) return null;
    if (i === ps.length) return new Map(sel);
    const p = ps[i]!;
    const active = p.activatedBy === null || chosen.has(p.activatedBy);
    const options: Array<string | null> = !active ? [null] : [...p.variants.map((v) => v.key), ...(p.optional ? [null] : [])];
    for (const o of options) {
      sel.set(p.id, o);
      if (o !== null) chosen.add(o);
      const r = go(i + 1);
      if (o !== null) chosen.delete(o);
      sel.delete(p.id);
      if (r) return r;
      if (over) return null;
    }
    return null;
  };
  const r = go(0);
  if (r) return { status: 'sat', sel: r };
  return { status: over ? 'unknown' : 'unsat' };
}

const holdsAll = (read: Formula['read'], sel: Sel): boolean => read.every((c) => evalAst(c.ast, sel));
const selects = (s: Sel, key: string): boolean => [...s.values()].includes(key);

function buildFormula(points: VariabilityPoint[], read: Formula['read'], unread: number): Formula {
  const valid: Sel[] = [];
  const f: Formula = { points, read, unread, valid, structural: 0 };
  try {
    f.structural = enumerate(points, (sel) => {
      if (holdsAll(read, sel)) valid.push(new Map(sel));
    });
  } catch (e) {
    if (!(e instanceof CapExceeded)) throw e;
    f.valid = null;
    f.capReason = `more than ${VARIABILITY_CAP} structural configurations: the enumeration is capped there and nothing is claimed`;
  }
  return f;
}

function analyse(f: Formula, excluded: string[]): FamilyAnalysis {
  if (f.valid === null) {
    return { established: false, reason: f.capReason, structural: 0, valid: 0, exact: false, void: false, core: [], dead: [], falseOptional: [], excludedPoints: excluded, configurations: [], connectionBroken: [], voidCore: null, redundant: [], deadWhy: [] };
  }
  const valid = f.valid;
  const core: string[] = [];
  const dead: string[] = [];
  for (const k of f.points.flatMap((p) => p.variants.map((v) => v.key))) {
    const n = valid.filter((s) => selects(s, k)).length;
    if (n === 0) dead.push(vname(f.points, k));
    else if (n === valid.length) core.push(vname(f.points, k));
  }
  const falseOptional: string[] = [];
  for (const p of f.points) {
    if (!p.optional || !p.configurable) continue;
    const act = valid.filter((s) => p.activatedBy === null || selects(s, p.activatedBy));
    if (act.length > 0 && act.every((s) => s.get(p.id))) falseOptional.push(p.name);
  }
  return {
    established: true,
    structural: f.structural,
    valid: valid.length,
    exact: f.unread === 0,
    void: valid.length === 0,
    core,
    dead,
    falseOptional,
    excludedPoints: excluded,
    configurations: valid.length <= 50 ? valid.map((s) => selText(f.points, s)) : [],
    connectionBroken: [],
    voidCore: null,
    redundant: [],
    deadWhy: [],
  };
}

/* ──────────────────── per-configuration connection typing ─────────────────── */

const CONNECTOR_KINDS = new Set(['ConnectionUsage', 'InterfaceUsage', 'Connector']);

/**
 * The feature a connector end denotes once the point it passes through is bound to its chosen variant: the end is
 * a feature owned by the point (`connect eng.p to ...`), and the variant may redefine it (`port :>> p : Sg`).
 * Anything else (the end is not under a chosen point, or the variant redefines nothing there) is the end itself.
 */
function endUnder(model: Model, endId: string, sel: Sel): string {
  const end = model.get(endId);
  if (!end || end.ownerId === null || !sel.has(end.ownerId)) return endId;
  const key = sel.get(end.ownerId);
  if (!key) return endId;
  const variant = model.get(key.slice(key.indexOf('/') + 1));
  if (!variant) return endId;
  const mine = new Set([endId, ...generalizationsOf(model, endId).map((g) => g.id)]);
  for (const f of members(model, variant.id)) {
    if (f.id === endId || mine.has(f.id)) continue;
    if (generalizationsOf(model, f.id).some((g) => mine.has(g.id))) return f.id;
  }
  return endId;
}

/** Why two port ends do not join (`undefined` when they do, or when there is no basis to judge): §7.12.1 conformance, else a shared port definition. */
function pairBreak(model: Model, a: string, b: string): string | undefined {
  const label = (id: string): string => model.qualifiedName(id) || model.get(id)?.declaredName || id;
  const pa = model.get(a);
  const pb = model.get(b);
  if (pa?.eClass !== 'PortUsage' || pb?.eClass !== 'PortUsage') return undefined;
  const mm = portMismatches(model, a, b);
  if (mm !== undefined) {
    if (mm.length === 0) return undefined;
    const m = mm[0];
    return `${label(m.port)}: \`${mismatchFeatureText(m, '')}\` ${m.reason === 'direction' ? 'meets a feature that is not its conjugate' : m.reason === 'contradiction' ? 'has opposite directions by the port\'s own types' : m.reason === 'nested' ? 'has no nested port of that name on the other end' : m.reason === 'undirected' ? 'has no same-named feature on the other end' : 'has no feature of a conforming definition on the other end'} (SysML v2 §7.12.1)`;
  }
  // The DECLARED definitions (a redefining port typed Sg is an Sg, whatever the port it redefines was typed).
  const da = declaredDefinitions(model, a).filter((d) => d.eClass === 'PortDefinition');
  const db = declaredDefinitions(model, b).filter((d) => d.eClass === 'PortDefinition');
  if (da.length === 0 || db.length === 0 || definitionsConform(model, a, b)) return undefined;
  const nm = (ds: ElementRecord[]): string => ds.map((x) => x.declaredName ?? `«${x.eClass}»`).join('/');
  return `${label(a)} : ${nm(da)} and ${label(b)} : ${nm(db)} do not conform (neither port definition specializes the other)`;
}

type ConnectionBreakBase = { connector: string; why: string; kind?: 'flow' };

/** The connectors of `owner` that are well-typed in the superset but ill-typed under a selection; memoised on the selections the connector ends pass through. */
function connectionChecker(model: Model, owner: ElementRecord): (sel: Sel) => Array<{ connector: string; why: string }> {
  const connectors = members(model, owner.id)
    .filter((c) => CONNECTOR_KINDS.has(c.eClass))
    .map((c) => ({ c, ends: connectorEndsOf(model, c.id) }))
    .filter((x) => x.ends.length === 2 && x.ends.every((e) => model.get(e)?.eClass === 'PortUsage'))
    .filter((x) => pairBreak(model, x.ends[0], x.ends[1]) === undefined); // ill-typed already in the superset: connection-compatibility's finding
  const relevant = [...new Set(connectors.flatMap((x) => x.ends.map((e) => model.get(e)?.ownerId).filter((o): o is string => typeof o === 'string')))];
  const cache = new Map<string, Array<{ connector: string; why: string }>>();
  return (sel) => {
    if (connectors.length === 0) return [];
    const key = relevant.map((id) => sel.get(id) ?? '-').join('|');
    const hit = cache.get(key);
    if (hit) return hit;
    const out: Array<{ connector: string; why: string }> = [];
    for (const { c, ends } of connectors) {
      const under = ends.map((e) => endUnder(model, e, sel));
      if (under[0] === ends[0] && under[1] === ends[1]) continue;
      const why = pairBreak(model, under[0], under[1]);
      if (why !== undefined) out.push({ connector: model.qualifiedName(c.id) || c.declaredName || c.id, why });
    }
    cache.set(key, out);
    return out;
  };
}

/* ───────────────────────── per-configuration item flows ────────────────────── */

const FLOW_KINDS = new Set(['Flow', 'FlowUsage', 'SuccessionFlowUsage']);

const definitionsAgree = (model: Model, defs: ElementRecord[], pdef: ElementRecord): boolean =>
  defs.some((d) => d.id === pdef.id || generalizationsOf(model, d.id).some((g) => g.id === pdef.id) || generalizationsOf(model, pdef.id).some((g) => g.id === d.id));

/**
 * The flows of `owner` that hold in the superset but not under a selection (SysML v2 §7.16, KerML §8.3.4.9: a flow
 * transfers its payload from the source feature to the target feature; each end is the feature the path names, read
 * in the instance the configuration selects). An end written through a variation point (`flow of F from eng.p.f to
 * ...`) is re-walked from the chosen variant by the names along the path: a feature the variant does not have is a
 * flow without that end, and the payload must still conform to the definitions of the feature found. A path that
 * does not pass a point, or a flow already ill-typed in the superset, is not judged here.
 */
function flowChecker(model: Model, owner: ElementRecord): FlowChecker {
  type Start = { kind: 'point'; id: string } | { kind: 'variant'; id: string; point: string };
  type End = { role: 'source' | 'target'; names: string[]; start: Start; end?: string };
  const pointNames = new Map(members(model, owner.id).filter((m) => m.declaredName).map((m) => [m.declaredName!, m.id]));
  const chainFrom = (end: string, stop: string): string[] | undefined => {
    const names: string[] = [];
    let cur = model.get(end);
    while (cur && cur.ownerId !== null && cur.ownerId !== stop) {
      if (!cur.declaredName) return undefined;
      names.unshift(cur.declaredName);
      cur = model.get(cur.ownerId);
    }
    if (!cur || cur.ownerId !== stop || !cur.declaredName) return undefined;
    return [cur.declaredName, ...names];
  };
  const unreadNotes: Array<{ connector: string; why: string }> = [];
  const label = (c: ElementRecord): string => (c.declaredName ? model.qualifiedName(c.id) || c.declaredName : `carrying ${payloadOf(c) ?? 'its payload'}`);
  const endsOf = (c: ElementRecord, mk: (names: string[]) => Start | undefined, stop: string, pointOnly: boolean): End[] => {
    const ends: End[] = [];
    for (const [role, ids, ref, written] of [['source', c.source, c.attrs.sourceRef, c.attrs.sourceChain], ['target', c.target, c.attrs.targetRef, c.attrs.targetChain]] as const) {
      const id = ids?.[0];
      if (id !== undefined) {
        // Inside a variant the end is often an anonymous redefinition: the path as written is then the path read.
        const ch = pointOnly ? chainFrom(id, stop) : typeof written === 'string' ? written.split('.') : undefined;
        if (ch === undefined) continue;
        if (pointOnly) {
          const start = mk(ch.slice(0, 1));
          if (start !== undefined && ch.length > 1) ends.push({ role, names: ch.slice(1), start, end: id });
        } else {
          const start = mk([]);
          if (start !== undefined) ends.push({ role, names: ch, start, end: id });
        }
      } else if (typeof ref === 'string' && pointOnly) {
        // An end the superset cannot resolve (a feature only one variant has): read through the point it starts at.
        const ch = ref.split('.');
        const start = ch.length > 1 ? mk(ch.slice(0, 1)) : undefined;
        if (start !== undefined) ends.push({ role, names: ch.slice(1), start });
        else if (ch.length > 1 && !pointNames.has(ch[0]!)) unreadNotes.push({ connector: label(c), why: `its ${role} ${ref} does not resolve and does not start at a member of ${model.qualifiedName(owner.id) || owner.declaredName || owner.id}, so it is not read per configuration` });
      }
    }
    return ends;
  };
  const flows: Array<{ c: ElementRecord; ends: End[]; pdef: ElementRecord | undefined }> = [];
  const pdefOf = (c: ElementRecord): ElementRecord | undefined => {
    const payload = payloadOf(c);
    return payload === undefined ? undefined : payloadDefinition(model, c.id, payload);
  };
  const isFlow = (c: ElementRecord): boolean => FLOW_KINDS.has(c.eClass) && c.attrs.isLibrary !== true;
  for (const c of model.children(owner.id).filter(isFlow)) {
    const ends = endsOf(c, (n) => {
      const id = pointNames.get(n[0]!);
      return id === undefined ? undefined : { kind: 'point', id };
    }, owner.id, true);
    if (ends.length > 0) flows.push({ c, ends, pdef: pdefOf(c) });
  }
  // A flow owned by a variant: its ends are read from that variant, in the configurations that select it.
  for (const pt of members(model, owner.id)) {
    for (const v of members(model, pt.id).filter(isVariantUsage)) {
      for (const c of model.children(v.id).filter(isFlow)) {
        const ends = endsOf(c, () => ({ kind: 'variant', id: v.id, point: pt.id }), v.id, false);
        if (ends.length > 0) flows.push({ c, ends, pdef: pdefOf(c) });
      }
    }
  }
  const relevant = [...new Set(flows.flatMap((x) => x.ends.map((e) => (e.start.kind === 'point' ? e.start.id : e.start.point))))];
  const cache = new Map<string, Array<{ connector: string; why: string; kind: 'flow' }>>();
  const violates = (role: 'source' | 'target', d: string | undefined): boolean => (role === 'source' ? d === 'in' : d === 'out');
  /** The ends whose direction is not told in some configuration. */
  const open = new Map<string, { connector: string; why: string }>();
  const breaks = (sel: Sel): Array<{ connector: string; why: string; kind: 'flow' }> => {
    if (flows.length === 0) return [];
    const key = relevant.map((id) => sel.get(id) ?? '-').join('|');
    const hit = cache.get(key);
    if (hit) return hit;
    const out: Array<{ connector: string; why: string; kind: 'flow' }> = [];
    for (const { c, ends, pdef } of flows) {
      for (const e of ends) {
        const vkey = e.start.kind === 'point' ? sel.get(e.start.id) : sel.get(e.start.point);
        if (!vkey) continue;
        const vid = vkey.slice(vkey.indexOf('/') + 1);
        if (e.start.kind === 'variant' && vid !== e.start.id) continue;
        let cur = model.get(vid);
        if (cur === undefined) continue;
        // A variant-owned flow may also name something outside the variant (`ecu.q.f`): not read from the variant.
        if (e.start.kind === 'variant' && featureIn(model, cur, e.names[0]!) === undefined) continue;
        let missing: string | undefined;
        // The port of the way that the others are in.
        let port: ElementRecord | undefined;
        for (const n of e.names) {
          const f = featureIn(model, cur, n);
          if (f === undefined) {
            missing = n;
            break;
          }
          if (cur.id !== vid && cur.eClass === 'PortUsage') port ??= cur;
          cur = f;
        }
        const pointName = model.get(e.start.kind === 'point' ? e.start.id : e.start.point)?.declaredName ?? '?';
        const path = e.start.kind === 'point' ? `${pointName}.${e.names.join('.')}` : e.names.join('.');
        if (missing !== undefined) {
          out.push({ kind: 'flow', connector: label(c), why: `its ${e.role} ${path}: the selected variant ${model.qualifiedName(vid) || vid} has no feature \`${missing}\`, so the flow has no ${e.role} there (SysML v2 §7.16)` });
          continue;
        }
        const guard = e.start.kind === 'point' && e.end !== undefined;
        const defs = declaredDefinitions(model, cur.id);
        const was = guard ? declaredDefinitions(model, e.end!) : [];
        if (pdef !== undefined && defs.length > 0 && !definitionsAgree(model, defs, pdef) && (was.length === 0 || definitionsAgree(model, was, pdef))) {
          out.push({ kind: 'flow', connector: label(c), why: `it carries ${pdef.declaredName ?? 'its payload'} but its ${e.role} ${path} is ${defs.map((d) => d.declaredName ?? `«${d.eClass}»`).join(', ')} in this configuration, and neither specialises the other (SysML v2 §7.16)` });
          continue;
        }
        // Direction (§7.16, §7.12.3).
        const inPort = port === undefined ? undefined : portItemsOf(model, port.id).find((x) => x.el.id === cur!.id);
        if (inPort?.open === 'contradicts' && cur.ownerId !== null && directedFeaturesOf(model, port!.id).some((x) => x.el.id === cur!.id)) {
          out.push({ kind: 'flow', connector: label(c), why: `its ${e.role} ${path} is \`in\` by one of the types its port has in this configuration and \`out\` by another (SysML v2 §7.12.3)` });
        } else if (inPort?.open !== undefined) {
          open.set(`${c.id} ${e.role}`, { connector: label(c), why: `its ${e.role} ${path} is in a port of a port that has a \`~\`, and which way it goes there is not decided (SysML v2 §7.12.3); write the \`~\` on the inner port` });
        } else if (inPort !== undefined) {
          const d = inPort.direction;
          const wasD = guard && model.get(e.end!)?.ownerId !== null && model.get(model.get(e.end!)!.ownerId!)?.eClass === 'PortUsage' ? directionSeen(model, e.end!) : undefined;
          if (violates(e.role, d) && !violates(e.role, wasD)) {
            out.push({ kind: 'flow', connector: label(c), why: `its ${e.role} ${path} is an \`${d}\` feature in this configuration; a flow's ${e.role} is ${e.role === 'source' ? 'an output' : 'an input'} (SysML v2 §7.16, §7.12.3)` });
          }
        }
      }
    }
    cache.set(key, out);
    return out;
  };
  return { breaks, notRead: () => [...unreadNotes, ...open.values()] };
}

type FlowChecker = { breaks: (sel: Sel) => Array<{ connector: string; why: string; kind: 'flow' }>; notRead: () => Array<{ connector: string; why: string }> };

/* ───────────────────────────── configurations ──────────────────────────── */

const QNAME = /^[A-Za-z_]\w*(::[A-Za-z_]\w*)+$/;

/**
 * The configurations of `owner`: every non-library usage that subsets it or is typed by it (not the owner
 * itself). The single list both the per-configuration reports and the displaced-constraint scan read, so a
 * clause written in a configuration body is found in exactly the usages the report enumerates.
 */
function configurationsOf(model: Model, owner: ElementRecord): ElementRecord[] {
  // What a configuration may stand on: the owner, and for a definition owner each user definition that specialises
  // it (`part def V2 :> V`, which inherits V's points and constraints, §7.6.2).
  const bases = new Set<string>([owner.id]);
  const subtypeDefs: ElementRecord[] = [];
  if (isDefinition(owner)) {
    for (const d of model.all()) {
      if (isLibrary(d) || !isDefinition(d) || d.id === owner.id) continue;
      if (generalizationsOf(model, d.id).some((g) => g.id === owner.id)) {
        bases.add(d.id);
        subtypeDefs.push(d);
      }
    }
  }
  // A usage is a configuration when it is typed by one of them, subsets one, or (for a usage owner) redefines it
  // (`part car : Vehicle { part :>> pt { … } }` configures the point owner `Vehicle::pt`); and so is a usage that
  // subsets or redefines a configuration (`part pt1 :> pt0 { … }`). The closure is taken to a fixed point.
  const kinds = isDefinition(owner) ? ['Subsetting', 'FeatureTyping'] : ['Subsetting', 'FeatureTyping', 'Redefinition'];
  const out: ElementRecord[] = [];
  const found = new Set<string>(bases);
  const candidates = model.all().filter((e) => !isLibrary(e) && isUsage(e) && e.id !== owner.id && e.attrs.implicit !== true);
  for (let grew = true; grew; ) {
    grew = false;
    for (const e of candidates) {
      if (found.has(e.id)) continue;
      const via = out.length === 0 ? kinds : [...kinds, 'Redefinition'];
      if (!via.some((c) => targets(model, e.id, c).some((t) => found.has(t.id)))) continue;
      found.add(e.id);
      out.push(e);
      grew = true;
    }
  }
  // A subtype definition that itself selects (`part def Car4 :> V { :>> engine = engine::e4; }`) is a configuration
  // written as a definition: every usage of it carries the selection, so it is judged like one.
  for (const d of subtypeDefs) {
    if (model.children(d.id).some((c) => isUsage(c) && rels(model, c.id, 'Redefinition').length + (Array.isArray(c.attrs.redefines) ? 1 : 0) > 0)) out.push(d);
  }
  return out;
}

function selectionsOf(
  model: Model,
  cfg: ElementRecord,
  points: VariabilityPoint[],
  cfgIds: ReadonlySet<string> = new Set(),
  seen: Set<string> = new Set(),
): { rows: SelectionRow[]; chosen: Map<string, string[]> } {
  const rows: SelectionRow[] = [];
  const chosen = new Map<string, string[]>();
  const pointById = new Map(points.map((p) => [p.id, p]));
  seen.add(cfg.id);
  // The point a redefinition stands for: its target, or what that target redefines in turn (`c2 :> c1 { :>> engine }`
  // redefines c1's `:>> engine`, which redefines the point; `part def V2 :> V { part :>> engine; }` likewise).
  const pointOf = (t: ElementRecord): VariabilityPoint | undefined => {
    const stack = [t];
    const visited = new Set<string>();
    while (stack.length > 0) {
      const x = stack.pop()!;
      if (visited.has(x.id)) continue;
      visited.add(x.id);
      const p = pointById.get(x.id);
      if (p !== undefined) return p;
      stack.push(...targets(model, x.id, 'Redefinition'));
    }
    return undefined;
  };

  const addValid = (p: VariabilityPoint, key: string, text: string, how: string): void => {
    rows.push({ point: p.name, text, status: 'valid', reason: `${how} names a variant of ${p.name}` });
    chosen.set(p.id, [...(chosen.get(p.id) ?? []), key]);
  };

  const visit = (m: ElementRecord): void => {
    if (!isUsage(m)) return;
    for (const c of model.children(m.id)) {
      if (c.eClass === 'BindingConnectorAsUsage' || c.eClass === 'BindingConnector') {
        rows.push({ point: null, text: 'bind …', status: 'not-read', reason: 'a `bind` connector is not read as a selection; write `part :>> p = p::v;`' });
      }
    }
    const redefined = targets(model, m.id, 'Redefinition')
      .map((t) => pointOf(t))
      .filter((p): p is VariabilityPoint => p !== undefined);
    // A redefinition the binder could not resolve (a nested point written
    // `:>> diameter` from the configuration's own scope) survives as the written
    // name in `attrs.redefines`; it is read as the point of that name when exactly
    // one point of the owner bears it, and ignored otherwise.
    if (rels(model, m.id, 'Redefinition').length === 0 && Array.isArray(m.attrs.redefines)) {
      for (const w of m.attrs.redefines as unknown[]) {
        const last = String(w).split('::').pop();
        const named = points.filter((p) => p.name === last);
        if (named.length === 1) redefined.push(named[0]);
      }
    }
    for (const p of redefined) {
      const label = `:>> ${p.name}`;
      const value = typeof m.attrs.value === 'string' ? (m.attrs.value as string).trim() : null;
      if (value === null && (typeof m.attrs.value === 'number' || typeof m.attrs.value === 'boolean')) {
        // `:>> n = 5`: a literal names no variant, and a variation specifies all its possible variants (§7.6.7).
        const lit = String(m.attrs.valueText ?? m.attrs.value);
        rows.push({ point: p.name, text: `${label} = ${lit}`, status: 'invalid', reason: `the literal ${lit} names no variant of ${p.name} (variants: ${p.variants.map((x) => x.name).join(', ')}); a variation point takes only its variants` });
      }
      if (value !== null) {
        if (m.attrs.defaultValue === true || m.attrs.initialValue === true) {
          rows.push({ point: p.name, text: `${label} ${m.attrs.defaultValue === true ? 'default' : ':='} ${value}`, status: 'not-read', reason: 'a default or initial value can be overridden; only `=` selects' });
        } else if (!QNAME.test(value)) {
          rows.push({
            point: p.name,
            text: `${label} = ${value}`,
            status: 'not-read',
            reason: /^[A-Za-z_]\w*$/.test(value) ? `the unqualified \`${value}\` is not read; write \`${p.name}::${value}\`` : 'the value is not a qualified name `p::v`',
          });
        } else {
          const text = `${label} = ${value}`;
          const parts = value.split('::');
          const v = parts[parts.length - 1];
          const prefix = parts.slice(0, -1).join('::');
          const hit = p.variants.find((x) => x.name === v);
          if (qualifierNames(p, prefix)) {
            if (hit) addValid(p, hit.key, text, '`=`');
            else rows.push({ point: p.name, text, status: 'invalid', reason: `\`${v}\` is not a variant of ${p.name} (variants: ${p.variants.map((x) => x.name).join(', ')})` });
          } else {
            const other = points.find((q) => q !== p && qualifierNames(q, prefix));
            if (other && other.variants.some((x) => x.name === v)) {
              rows.push({ point: p.name, text, status: 'invalid', reason: `\`${value}\` is a variant of ${other.name}, not of ${p.name}` });
            } else {
              rows.push({ point: p.name, text, status: 'not-read', reason: `the qualifier \`${prefix}\` is neither ${p.name} nor its variation definition` });
            }
          }
        }
      }
      for (const t of targets(model, m.id, 'Subsetting')) {
        const hit = p.variants.find((x) => x.key === `${p.id}/${t.id}`);
        const text = `${label} :> ${hit ? `${p.name}::${hit.name}` : model.qualifiedName(t.id) || t.declaredName || t.id}`;
        if (hit) addValid(p, hit.key, text, '`:>`');
        else if (points.some((q) => q !== p && q.variants.some((x) => x.key === `${q.id}/${t.id}`))) {
          rows.push({ point: p.name, text, status: 'invalid', reason: `${t.declaredName} is a variant of another point, not of ${p.name}` });
        } else {
          const via = p.variants.find((x) => x.referenced === t.id);
          rows.push({
            point: p.name,
            text,
            status: 'not-read',
            reason: via
              ? `${t.declaredName} is what the variant ${p.name}::${via.name} references, not the variant; write \`:> ${p.name}::${via.name}\``
              : `${t.declaredName ?? 'the target'} is not a variant of ${p.name}; subsetting a non-variant is not a selection`,
          });
        }
      }
      const typed = targets(model, m.id, 'FeatureTyping');
      if (typed.length > 0 && value === null) {
        rows.push({ point: p.name, text: `${label} : ${typed.map((t) => t.declaredName).join(', ')}`, status: 'not-read', reason: 'typing names a type, not a variant; it is not a selection' });
      }
      const mult = multiplicityOf(m);
      if (mult !== null && value === null && targets(model, m.id, 'Subsetting').length === 0 && typed.length === 0) {
        // `:>> sunroof [1]` requires a variant without naming one (§7.6.3, §7.6.7): neither "none" nor a choice.
        rows.push({ point: p.name, text: `${label} [${mult}]`, status: 'not-read', reason: 'a multiplicity on the point names no variant, and a required point with no variant named is not the "no variant" configuration' });
      }
    }
    // A nested configuration (`part spare : V { … }`) selects in its own context (§7.6.2), not this one's.
    for (const c of members(model, m.id)) if (!cfgIds.has(c.id)) visit(c);
  };
  for (const c of members(model, cfg.id)) if (!cfgIds.has(c.id)) visit(c);
  // Selections a configuration inherits from the configuration or selecting definition it specialises (`c2 :> c1`,
  // `c3 : V4`): a usage inherits its general's features (§7.6.2), so every point the configuration does not redefine
  // itself keeps the general's selection.
  for (const kind of ['Subsetting', 'FeatureTyping', 'Redefinition']) {
    for (const g of targets(model, cfg.id, kind)) {
      if (!cfgIds.has(g.id) || seen.has(g.id)) continue;
      const inh = selectionsOf(model, g, points, cfgIds, seen);
      const gName = model.qualifiedName(g.id) || g.declaredName || g.id;
      for (const [pid, picks] of inh.chosen) {
        const own = chosen.get(pid);
        if (own === undefined) {
          chosen.set(pid, picks);
          continue;
        }
        // The general fixed the choice (`= p::v`): "such a binding cannot be overridden in a redefinition of the usage"
        // (§7.13.1), so another variant here states two values for the point.
        const p = pointById.get(pid);
        const variant = (key: string | undefined): string => p?.variants.find((x) => x.key === key)?.name ?? '?';
        if (p !== undefined && picks.length === 1 && own.length === 1 && own[0] !== picks[0]) {
          rows.push({
            point: p.name,
            text: `${p.name}::${variant(own[0])} over ${p.name}::${variant(picks[0])}`,
            status: 'invalid',
            reason: `${gName} fixes ${p.name} to ${variant(picks[0])}, and a value written with \`=\` cannot be overridden in a redefinition (SysML v2 §7.13.1)`,
          });
        }
      }
      for (const r of inh.rows) {
        const p = r.point === null ? undefined : points.find((x) => x.name === r.point);
        if (p !== undefined && rows.some((x) => x.point === p.name)) continue;
        rows.push({ ...r, text: `${r.text} (from ${gName})` });
      }
    }
  }
  return { rows, chosen };
}

function configurations(
  model: Model,
  owner: ElementRecord,
  f: Formula,
  diags: VariabilityDiagnostic[],
  breaksOf: (sel: Sel) => ConnectionBreakBase[],
  completeOut: Map<string, { name: string; sel: Sel }>,
  cfgs: ElementRecord[],
  withheld: Set<string>,
): ConfigurationReport[] {
  const out: ConfigurationReport[] = [];
  const conf = f.points.filter((p) => p.configurable);
  const cfgIdSet = new Set(cfgs.map((c) => c.id));
  for (const cfg of cfgs) {
    const name = model.qualifiedName(cfg.id) || cfg.declaredName || cfg.id;
    const { rows, chosen } = selectionsOf(model, cfg, f.points, cfgIdSet);
    // Points are in preorder, so a parent is settled before its nested points.
    const sel: Sel = new Map();
    const active = new Set<string>();
    for (const p of conf) {
      const picks = chosen.get(p.id) ?? [];
      if (picks.length === 0) continue;
      if (picks.length > 1) {
        rows.push({ point: p.name, text: picks.map((k) => vname(f.points, k)).join(' and '), status: 'invalid', reason: `${p.name} is selected more than once` });
        continue;
      }
      if (p.activatedBy !== null && !active.has(p.activatedBy)) {
        rows.push({ point: p.name, text: vname(f.points, picks[0]), status: 'invalid', reason: `${p.name} is inactive: it exists only when ${vname(f.points, p.activatedBy)} is selected (P3)` });
        continue;
      }
      sel.set(p.id, picks[0]);
      active.add(picks[0]);
    }
    const missing: string[] = [];
    const act2 = new Set<string>();
    for (const p of conf) {
      const s = sel.get(p.id);
      if (s) act2.add(s);
      else if ((p.activatedBy === null || act2.has(p.activatedBy)) && !p.optional && !(chosen.get(p.id)?.length)) missing.push(p.name);
    }
    for (const r of rows) {
      if (r.status === 'invalid') diags.push({ code: VARIABILITY_CODES.invalidSelection, severity: 'error', message: `${name}: invalid selection \`${r.text}\` — ${r.reason}`, elementId: cfg.id });
      if (r.status === 'not-read') diags.push({ code: VARIABILITY_CODES.selectionNotRead, severity: 'info', message: `${name}: \`${r.text}\` is not read as a selection — ${r.reason}`, elementId: cfg.id });
    }
    const rep: ConfigurationReport = { id: cfg.id, name, selections: rows, status: 'partial', missing };
    const extending = (valid: Sel[]): Sel[] => valid.filter((s) => [...sel.entries()].every(([k, v]) => s.get(k) === v));
    if (rows.some((r) => r.status === 'invalid')) {
      rep.status = 'invalid';
    } else if (rows.some((r) => r.status === 'not-read')) {
      rep.status = 'not-evaluated';
      rep.note = 'a spelling that is not read might select; no verdict is given over this configuration';
    } else if (f.valid === null) {
      rep.status = 'not-evaluated';
      rep.note = f.capReason;
    } else if (missing.length > 0) {
      if (withheld.has(cfg.id)) {
        // A clause written in this configuration's body is not read, so its completion claim is withheld with
        // the verdict: the clause may exclude the very completion the enumeration would offer, and a partial
        // configuration has no decided negative to keep (it is missing selections, not violating them). This
        // is why the check precedes the completion computation here — the complete branch below computes
        // `bad` first, so a decided VIOLATED is still never downgraded.
        rep.status = 'not-evaluated';
        rep.note = 'a constraint written in this configuration is not read: no verdict is given over it';
      } else {
        rep.status = 'partial';
        const ext = extending(f.valid);
        rep.completes = ext.length > 0;
        const qual = f.unread > 0 ? ' over the constraints read' : '';
        if (ext.length > 0) {
          rep.completion = selText(f.points, ext[0]);
          rep.forced = conf
            .filter((p) => !sel.has(p.id) && ext[0].get(p.id) && ext.every((s) => s.get(p.id) === ext[0].get(p.id)))
            .map((p) => vname(f.points, ext[0].get(p.id)!));
          diags.push({ code: VARIABILITY_CODES.partial, severity: 'warning', message: `${name}: partial — no selection for ${missing.join(', ')}; completes${qual}; forced: ${rep.forced.join(', ') || 'nothing'}`, elementId: cfg.id });
        } else {
          const blockers = f.read
            .filter((c) => {
              let n = 0;
              enumerate(f.points, (s) => {
                if (evalAst(c.ast, s) && [...sel.entries()].every(([k, v]) => s.get(k) === v)) n++;
              });
              return n === 0;
            })
            .map((c) => c.row.name);
          rep.blockedBy = blockers.length > 0 ? blockers : ['the constraints jointly'];
          diags.push({ code: VARIABILITY_CODES.partial, severity: 'warning', message: `${name}: partial and CANNOT be completed — no valid configuration extends it (blocked by ${rep.blockedBy.join(', ')})`, elementId: cfg.id });
        }
      }
    } else {
      const bad = f.read.filter((c) => !evalAst(c.ast, sel));
      if (bad.length === 0) completeOut.set(cfg.id, { name, sel: new Map(sel) });
      if (bad.length > 0) {
        rep.status = 'violated';
        rep.violated = bad.map((c) => c.row.name);
        rep.violatedIds = bad.map((c) => c.row.id);
        for (const c of bad) diags.push({ code: VARIABILITY_CODES.constraintViolated, severity: 'error', message: `${name}: the selection constraint ${c.row.name} is VIOLATED by ${selText(f.points, sel).join(', ')}`, elementId: cfg.id });
      } else if (withheld.has(cfg.id)) {
        // A clause written in this configuration's body is not read, so the configuration is given no verdict.
        // This branch is placed AFTER the `bad` check on purpose: a decided VIOLATED outranks withholding, so a
        // displaced clause never downgrades a negative this analysis did decide.
        rep.status = 'not-evaluated';
        rep.note = 'a constraint written in this configuration is not read: no verdict is given over it';
      } else {
        const broken = breaksOf(sel);
        if (broken.length > 0) {
          rep.connectionBroken = broken.map((b) => ({ configuration: name, ...b }));
          for (const b of rep.connectionBroken) diags.push({ code: VARIABILITY_CODES.connectionBroken, severity: 'error', message: `${name}: the ${b.kind ?? 'connection'} ${b.connector} breaks under ${selText(f.points, sel).join(', ')} — ${b.why}`, elementId: cfg.id });
        }
        rep.status = f.unread === 0 ? 'holds' : 'holds-over-read-constraints';
      }
    }
    out.push(rep);
  }
  return out;
}

/* ───────────── per-configuration evaluation of attribute constraints and requirements (V4) ─────────────
 *
 * PRODUCT-BASED, EXACT UNDER THE ENUMERATION CAP. An owner's `assert constraint` that is not a selection
 * constraint (`eng.mass <= limit`) and a requirement satisfied by a part on a path through a point
 * (`satisfy R by c1.eng`) are evaluated in every configuration the family enumerates, with the SELECTED variant's
 * values visible through the feature chain: `eng.mass` reads the `mass` the chosen variant redefines (or, failing
 * that, the point's own). The expression evaluator is the one every lane reads (`./expr`); only its scope is
 * this module's selection overlay. A value the overlay cannot read (no stated number/boolean, a nested chain, an
 * inactive or unselected point, an arrow, a call, a qualified name) makes THAT configuration UNDECIDED and the
 * family verdict undecided: `holds` is the conjunction over ALL enumerated configurations, never a pass past one
 * undecided. A VIOLATED configuration is `variability-configuration-violates` (error); it is only a warning when
 * constraints this analysis does not read might exclude that configuration.
 * Spec: SysML v2 §7.6.7 (variation, variant, selection by redefinition); §7.19 (constraint and requirement
 * evaluation; `satisfy`, subject).
 */

const KEY_ELEMENT = (key: string): string => key.slice(key.indexOf('/') + 1);

/** The number or Boolean an attribute named `attr` states on `holder` (own redefinition or declaration), or undefined. */
function statedValue(model: Model, holder: ElementRecord, attr: string): number | boolean | undefined {
  const hits = members(model, holder.id).filter(
    (m) => m.eClass === 'AttributeUsage' && (m.declaredName === attr || targets(model, m.id, 'Redefinition').some((t) => t.declaredName === attr)),
  );
  if (hits.length !== 1) return undefined;
  // A `default` or `:=` value is overridable, so it is not the value the configuration has.
  if (hits[0].attrs.defaultValue === true || hits[0].attrs.initialValue === true) return undefined;
  // Nor is a number with a unit read here, where its unit would be lost.
  if (hits[0].attrs.unit !== undefined) return undefined;
  const v = hits[0].attrs.value;
  return typeof v === 'number' || typeof v === 'boolean' ? v : undefined;
}

/** The value `point.attr` has under `sel`: the chosen variant's, else the point's own. Undefined = not read. */
function pointValue(model: Model, p: VariabilityPoint, attr: string, sel: Sel): number | boolean | undefined {
  const key = sel.get(p.id);
  if (!key) return undefined;
  const variant = p.variants.find((v) => v.key === key);
  const vel = model.get(variant?.referenced ?? KEY_ELEMENT(key));
  if (!vel) return undefined;
  const own = statedValue(model, vel, attr);
  if (own !== undefined) return own;
  const pel = model.get(p.id);
  return pel ? statedValue(model, pel, attr) : undefined;
}

/**
 * Why a dotted path cannot be read as one value in the instance `inst` (undefined when it can): each segment must be a
 * feature of multiplicity exactly 1 (none written = 1), since `a.b.c` through a feature with other bounds names several
 * values, not one (SysML v2 §7.6.6 feature chains).
 */
function chainRefusal(model: Model, inst: ElementRecord, segs: readonly string[], kept: ReadonlySet<string>): string | undefined {
  let cur = inst;
  for (const seg of segs) {
    const f = featureIn(model, cur, seg);
    if (f === undefined) return undefined;
    const m = [f, ...redefinedClosure(model, f)].map(multiplicityOf).find((x) => x !== null);
    if (m !== undefined && m !== null && !/^1(\.\.1)?$/.test(m)) return `${seg} has multiplicity [${m}], so the path names more than one value`;
    const g = asSelected(model, f, kept);
    if (g === undefined) return undefined;
    cur = g;
  }
  return undefined;
}

interface EvalScope {
  points: readonly VariabilityPoint[];
  /** The points by the name an expression uses for the selected part (`eng`). */
  alias: Map<string, VariabilityPoint>;
  /** Where a name is looked up: the owner, or the configuration. */
  holder: ElementRecord;
  /** The usage of the model whose values are read, where one is asked and not the family as declared. */
  cfg?: ElementRecord;
  /** Of a clause of a requirement: the name of its subject, the way from `holder` to what that is, and the requirement whose names the others are. */
  asked?: { subject: string | undefined; place: readonly string[]; within: ElementRecord };
}

/** The scope of a text over the names of `holder`, the family or, with values of its own, a configuration. */
function scopeOf(f: Formula, holder: ElementRecord, cfg?: ElementRecord): EvalScope {
  const alias = new Map<string, VariabilityPoint>();
  // One in a variant may have the name of another: that of the family itself is meant by the name alone.
  for (const p of f.points) if (p.configurable && (!alias.has(p.name) || p.activatedBy === null)) alias.set(p.name, p);
  return { points: f.points.filter((p) => p.configurable), alias, holder, ...(cfg === undefined ? {} : { cfg }) };
}

/**
 * Where a path through the point `p` starts in the configuration `cfg`: the variant selected there, or the configuration's
 * own usage where it subsets that variant (`part :>> eng :> eng::va { attribute :>> q = 5; }` has va's features and its own).
 * A configuration that gives a feature of the point a value in any other way is refused: the variant's would be read for it.
 */
function pointIn(model: Model, cfg: ElementRecord, p: VariabilityPoint, variant: ElementRecord): ElementRecord | { refusal: string } {
  const own = featureIn(model, cfg, p.name);
  if (own !== undefined && own.id !== p.id && targets(model, own.id, 'Subsetting').some((t) => t.id === variant.id)) return own;
  for (const c of [cfg, ...generalizationsOf(model, cfg.id)]) {
    for (const u of model.descendants(c.id)) {
      if (!isUsage(u) || u.id === p.id || !redefinedClosure(model, u).some((g) => g.id === p.id)) continue;
      const given = model.descendants(u.id).find((d) => isUsage(d) && d.attrs.value !== undefined);
      if (given !== undefined) return { refusal: `${nameOf(model, c) ?? c.id} gives ${nameOf(model, given) ?? given.id} a value of its own` };
    }
  }
  return variant;
}

/** The number a package around the constraint `id` states under `name`, which is the same in every configuration. */
function ofPackage(model: Model, id: ElementId, name: string): InstanceRead {
  const named = resolveFullName(model, name, id);
  const holder = named?.ownerId == null ? undefined : model.get(named.ownerId);
  if (named === undefined || !isUsage(named) || isLibrary(named) || holder?.eClass.endsWith('Package') !== true) return undefined;
  return typeof named.attrs.value === 'number' ? valueOf(model, named, holder, '', new Set()) : undefined;
}

/** The text of the constraint `id` in one configuration. */
function evaluateText(model: Model, id: ElementId, text: string, sc: EvalScope, sel: Sel): ConfigurationEvaluation {
  const configuration = selText([...sc.points], sel).join(', ');
  const why = unreadCall(model, id);
  if (why !== undefined) return { configuration, word: 'UNDECIDED', values: [], reason: why };
  const read: string[] = [];
  let node;
  // A body with `[unit]` literals is parsed with each folded; both forms are evaluated with units, as a check's body is.
  let lowered: ReturnType<typeof parseRelationBody>;
  try {
    node = parseExpr(text);
  } catch {
    lowered = parseRelationBody(text);
    if (lowered === undefined || !lowered.resolved) {
      return { configuration, word: 'UNDECIDED', values: [], reason: 'the body is not an expression this tool parses' };
    }
    node = substituteLiterals(lowered.node, lowered.literals);
  }
  const refusal = exprRefusal(node);
  if (refusal !== undefined) return { configuration, word: 'UNDECIDED', values: [], reason: refusal.detail };
  const unread: string[] = [];
  // The variants this configuration selects, for the instance reader: a path is walked through the instances it
  // names, each variation as its selected variant, each step the nearest redefinition.
  const kept = new Set<string>();
  for (const [pid, key] of sel) {
    if (key === null) continue;
    const p = sc.points.find((x) => x.id === pid);
    const variant = p?.variants.find((x) => x.key === key);
    kept.add(variant?.referenced ?? KEY_ELEMENT(key));
  }
  type Value = Extract<InstanceRead, { value: unknown }>;
  const walk = (name: string): Value | undefined => {
    const written = name.split('.');
    // A clause names its subject, which is a part here, or a limit of the requirement.
    const ofFamily = sc.asked === undefined || written[0] === sc.asked.subject;
    const parts = sc.asked !== undefined && ofFamily ? [...sc.asked.place, ...written.slice(1)] : written;
    if (parts.length === 0) return undefined;
    const holder = ofFamily ? sc.holder : sc.asked!.within;
    const alias = ofFamily ? sc.alias.get(parts[0]!) : undefined;
    const start = alias === undefined ? holder : parts.length > 1 ? model.get(alias.id) : undefined;
    const selected = start === undefined || alias === undefined ? start : asSelected(model, start, kept);
    const at = selected === undefined || alias === undefined || sc.cfg === undefined ? selected : pointIn(model, sc.cfg, alias, selected);
    if (at !== undefined && 'refusal' in at) {
      unread.push(`${name} (${at.refusal})`);
      return undefined;
    }
    const from = at;
    // A point named alone (`variation attribute bw { variant attribute hi = 20.0; … }`) is its selected variant's value.
    const alone = alias !== undefined && parts.length === 1 ? model.get(alias.id) : undefined;
    const chosen = alone === undefined ? undefined : asSelected(model, alone, kept);
    const multiple = from === undefined || parts.length < 2 ? undefined : chainRefusal(model, from, alias === undefined ? parts : parts.slice(1), kept);
    if (multiple !== undefined) {
      unread.push(`${name} (${multiple})`);
      return undefined;
    }
    const walked =
      chosen !== undefined && chosen.id !== alone!.id
        ? valueOf(model, chosen, holder, '', kept)
        : from === undefined
          ? undefined
          : (readPath(model, from, alias === undefined ? parts : parts.slice(1), '', kept) ?? (alias === undefined && parts === written ? ofPackage(model, id, name) : undefined));
    if (walked !== undefined && 'refusal' in walked) {
      unread.push(`${name} (${walked.refusal})`);
      return undefined;
    }
    if (walked !== undefined) return walked;
    if (lowered !== undefined) {
      unread.push(`${name} (not read in a body with units)`);
      return undefined;
    }
    let v: number | boolean | undefined;
    const p = alias;
    if (p !== undefined) {
      if (!sel.get(p.id)) unread.push(`${name} (${p.name} has no selected variant here)`);
      else if (parts.length !== 2) unread.push(`${name} (only point.attribute is read)`);
      else v = pointValue(model, p, parts[1]!, sel);
    } else if (parts.length === 1) v = statedValue(model, holder, parts[0]!);
    if (v === undefined && !unread.some((u) => u.startsWith(name))) unread.push(`${name} (no stated number or Boolean)`);
    return v === undefined ? undefined : { value: v };
  };
  const walked = new Map<string, Value | undefined>();
  const valueNamed = (name: string): Value | undefined => {
    if (walked.has(name)) return walked.get(name);
    const v = walk(name);
    walked.set(name, v);
    if (v !== undefined) read.push(`${name} = ${String(v.value)}${v.unit ? ` [${v.unit}]` : v.dim !== undefined ? ' (SI)' : ''}`);
    return v;
  };
  const withUnits = readText(text, (name) => {
    const v = valueNamed(name);
    if (v === undefined) return undefined;
    if (typeof v.value === 'boolean') return { b: v.value };
    // The number as written, in the unit it is written in, where one is: it is exact, and 5000 [g] is then 5 [kg].
    const { value, unit } = v.written ?? { value: v.value, unit: v.unit };
    const known = unit === undefined || unit === '' ? undefined : resolveUnit(unit);
    const quantity: Quantity = { magnitude: value, dimension: known?.dimension ?? v.dim ?? DIMENSIONLESS };
    if (unit !== undefined && unit !== '') quantity.unit = unit;
    if (known?.offsetSI) quantity.absolute = true;
    const [exact] = exactOf(v);
    if (exact !== undefined) quantity.exact = exact;
    return { q: quantity };
  });
  const decided = (value: boolean): ConfigurationEvaluation => ({ configuration, word: value ? 'HOLDS' : 'VIOLATED', values: [...new Set(read)] });
  if (withUnits !== undefined && 'b' in withUnits) return decided(withUnits.b);
  // What the reader with units gives no verdict to is read in plain numbers only where that is one reading: no `[unit]` literal,
  // and every bare number in the unit of the quantity it stands beside, as a check reads it.
  const plain = (v: Value | undefined): { value: number | boolean; unit?: string } | undefined => v?.written ?? v;
  const r = evaluate(node, (name) => plain(valueNamed(name))?.value);
  const values = [...new Set(read)];
  const quantities = new Map<string, UnitScale>();
  let foreign: string | undefined;
  for (const [name, v] of walked) {
    if (v === undefined || typeof v.value === 'boolean') continue;
    const unit = plain(v)!.unit ?? '';
    const u = unit === '' ? undefined : resolveUnit(unit);
    if (unit !== '' && u === undefined) foreign ??= unit;
    // A derived quantity has no unit its author wrote a bare number in, which the check refuses beside it (gate (e)).
    if (v.written === undefined && (u !== undefined || v.dim !== undefined)) unread.push(`${name} (a derived quantity, in a body without units)`);
    if (u !== undefined) quantities.set(name, { factor: u.factorToSI, offset: u.offsetSI ?? 0, dimension: u.dimension });
    else if (v.dim !== undefined) quantities.set(name, { factor: 1, offset: 0, dimension: v.dim });
  }
  const others = foreign === undefined ? undefined : [...walked.values()].some((v) => v !== undefined && typeof v.value === 'number' && (v.unit ?? '') !== foreign && (v.unit !== undefined || v.dim !== undefined));
  const fault = lowered !== undefined ? 'the dimensions of the body do not agree' : others ? `nothing here converts the unit ${foreign}` : plainReadingFault(node, quantities);
  if ('value' in r && typeof r.value === 'boolean' && unread.length === 0) {
    return fault === undefined ? decided(r.value) : { configuration, word: 'UNDECIDED', values, reason: fault };
  }
  return { configuration, word: 'UNDECIDED', values, reason: unread.length > 0 ? `not read: ${[...new Set(unread)].join('; ')}` : 'the body does not evaluate to a Boolean' };
}

function summarise(
  kind: FamilyEvaluation['kind'],
  id: string,
  name: string,
  text: string,
  results: ConfigurationEvaluation[],
  total: number,
  inDoubt: (configuration: number) => boolean,
  enumerated: boolean,
): FamilyEvaluation {
  const count = (w: ConfigurationEvaluation['word']): number => results.filter((x) => x.word === w).length;
  const violated = count('VIOLATED');
  const undecided = count('UNDECIDED');
  const complete = enumerated && results.length === total;
  const qualified = violated > 0 && results.every((x, i) => x.word !== 'VIOLATED' || inDoubt(i));
  const verdict: FamilyEvaluation['verdict'] = violated > 0 && !qualified ? 'violated' : violated === 0 && undecided === 0 && complete ? 'holds' : 'undecided';
  return {
    kind,
    id,
    name,
    text,
    verdict,
    holds: count('HOLDS'),
    violated,
    undecided,
    coverage: !enumerated ? 'undecided: 0 enumerated (the enumeration is capped)' : undecided === 0 ? `exact: all ${total} enumerated` : `undecided: ${total - undecided} of ${total} enumerated`,
    items: [...results.filter((x) => x.word === 'VIOLATED').slice(0, 50), ...results.filter((x) => x.word === 'UNDECIDED').slice(0, 50)],
    qualified,
  };
}

function nameOrText(name: string, text: string): string {
  return name === '<anonymous>' ? `\`${text.length > 60 ? `${text.slice(0, 57)}...` : text}\`` : name;
}

/**
 * What is said of a family that no `point == point::variant` says: an assertion of its own body or of a definition it uses, over the
 * values of what is selected. ONE RULE for all of them: each is evaluated in every valid configuration. One that is decided in each
 * is read; and only one that is undecided in a configuration leaves in doubt whether the others allow that configuration.
 */
interface Judged {
  row: ConstraintRow;
  /** Of a definition the family uses. */
  asserted?: Asserted;
  /** Its reading in each of the valid configurations, in their order; none where they are not enumerated or it is not written out. */
  per?: ConfigurationEvaluation[];
}

/** The most configurations an assertion of a definition is evaluated in. */
const EVALUATED = 20_000;

const variantsOf = (f: Formula): Points => new Map(f.points.filter((p) => p.configurable).map((p) => [p.id, p.variants.map((v) => KEY_ELEMENT(v.key))]));

/** Is it asserted in a configuration? One of a variant is where that variant is selected. */
const assertedIn = (a: Asserted, sel: Sel): boolean => a.of.length === 0 || a.of.some((all) => all.every((c) => KEY_ELEMENT(sel.get(c.point) ?? '') === c.variant));

/** An assertion of {@link assertedOfFeatures} read in one configuration: nothing is violated where it is not asserted. */
function evaluateAsserted(model: Model, a: Asserted, text: string, sc: EvalScope, sel: Sel): ConfigurationEvaluation {
  return assertedIn(a, sel) ? evaluateText(model, a.constraint.id, text, sc, sel) : { configuration: selText([...sc.points], sel).join(', '), word: 'HOLDS', values: [] };
}

/** An assertion of {@link assertedOfFeatures} as a row of the family, which no `point == point::variant` stands in. */
const assertedRow = (a: Asserted): ConstraintRow => ({
  asserted: true,
  id: a.constraint.id,
  name: a.name,
  text: 'text' in a.as ? a.as.text : String(a.constraint.attrs.expression).replace(/\s+/g, ' ').trim(),
  read: false,
  reason: 'text' in a.as ? 'stands in a definition the family uses, and says of its features what no comparison `point == point::variant` says' : `stands in a definition the family uses, and is not evaluated here: ${a.as.why}`,
});

const isOpenIn = (j: Judged, configuration: number): boolean => j.per === undefined || j.per[configuration]?.word === 'UNDECIDED';

/**
 * Every assertion the selections do not decide, evaluated in each valid configuration. One of a definition that is undecided or
 * violated in one of them joins `rows`. The count of the valid configurations stays an upper bound beside each such one, of either kind.
 */
function judgedIn(model: Model, owner: ElementRecord, f: Formula, rows: ConstraintRow[], definitions: boolean): Judged[] {
  const sc = scopeOf(f, owner);
  const own = rows.filter((row) => !row.read).map((row): Judged => {
    const { negated, isNegated } = model.require(row.id).attrs;
    const text = negated === true || isNegated === true ? `not (${row.text})` : row.text;
    return { row, ...(f.valid === null ? {} : { per: f.valid.map((sel) => evaluateText(model, row.id, text, sc, sel)) }) };
  });
  const used = (definitions ? assertedOfFeatures(model, owner, variantsOf(f)) : []).map((asserted): Judged => {
    const row = assertedRow(asserted);
    const per = !('text' in asserted.as) || f.valid === null || f.valid.length > EVALUATED ? undefined : f.valid.map((sel) => evaluateAsserted(model, asserted, row.text, sc, sel));
    return { row, asserted, ...(per === undefined ? {} : { per }) };
  });
  for (const j of [...own, ...used]) {
    if (j.per?.some((r) => r.word === 'UNDECIDED') === false) {
      j.row.decided = true;
      delete j.row.reason;
      if (j.per.every((r) => r.word === 'HOLDS')) continue;
    }
    f.unread++;
    if (j.asserted !== undefined) rows.push(j.row);
  }
  return [...own, ...used];
}

/** What the definitions a complete configuration uses, itself and by what it has from the family, assert of its features, with its own values. */
function assertedInConfiguration(model: Model, owner: ElementRecord, f: Formula, cfg: ElementRecord, name: string, sel: Sel): { row: ConstraintRow; r: ConfigurationEvaluation }[] {
  return assertedOfFeatures(model, cfg, variantsOf(f)).filter((a) => a.constraint.ownerId !== owner.id && assertedIn(a, sel)).map((a) => {
    const row = assertedRow(a);
    return { row, r: 'text' in a.as ? evaluateText(model, row.id, row.text, scopeOf(f, cfg, cfg), sel) : { configuration: name, word: 'UNDECIDED', values: [], reason: a.as.why } };
  });
}

/** A requirement that a part of a family or of a configuration, or that one itself, is said to satisfy. */
interface Promised {
  satisfy: ElementRecord;
  name: string;
  text: string;
  clauses: { said: Said; subject: string | undefined }[];
  /** The names from the family to the part. */
  place: readonly string[];
  /** The variants that have it: it is no matter of a configuration without one of them. */
  variants: readonly ElementId[];
  /** Why it is not evaluated. */
  why?: string;
}

/** `place` as names of the family `at`, and the variants it goes through; `undefined` where it leads to nothing. */
function inFamily(model: Model, at: ElementRecord, place: readonly string[]): { place: string[]; variants: ElementId[] } | undefined {
  const out = { place: [] as string[], variants: [] as ElementId[] };
  let cur = at;
  for (const name of place) {
    const kinds = [cur, ...redefinedClosure(model, cur), ...model.typesOf(cur.id)];
    const variant = kinds.flatMap((g) => members(model, g.id)).find((m) => isVariantUsage(m) && nameOf(model, m) === name);
    const next = variant ?? featureIn(model, cur, name);
    if (next === undefined) return undefined;
    if (variant === undefined) out.place.push(name);
    else out.variants.push(variant.id);
    cur = next;
  }
  return out;
}

/**
 * The requirements that something of `at`, the family or a configuration, is said to satisfy, wherever that is written
 * ({@link ./promises}), and in which a selection has a part. Any other is the matter of a check, and is not here.
 */
function promisedOf(model: Model, at: ElementRecord, f: Formula): Promised[] {
  if (!model.ofKind('Satisfy').some((s) => !isLibrary(s))) return [];
  const promises = promisesIn(model);
  const names: string[] = [];
  let root = at;
  while (!isType(root) && root.ownerId !== null) {
    const holder = model.require(root.ownerId);
    const name = effectiveNameOf(model, root);
    if (name === undefined || !(isUsage(holder) || isType(holder))) break;
    names.unshift(name);
    root = holder;
  }
  const holding = promises.of(root);
  const below = (h: { place: readonly string[] }): boolean => names.every((n, i) => h.place[i] === n);
  const placed: { satisfy: ElementRecord; at?: { place: string[]; variants: ElementId[] }; why?: string }[] = [];
  const place = (satisfy: ElementRecord, path: readonly string[], why?: string): void => {
    const there = inFamily(model, at, path);
    placed.push({ satisfy, ...(there === undefined ? { why: `where \`${path.join('.')}\` leads is not told` } : { at: there }), ...(why === undefined ? {} : { why }) });
  };
  // What is promised of a variation is asked with the variant selected, and not of each again.
  for (const h of holding.held) if (below(h) && !(h.byThat && (inFamily(model, at, h.place.slice(names.length))?.variants.length ?? 0) > 0)) place(h.promise.satisfy, h.place.slice(names.length));
  for (const h of holding.loose) if (below(h)) place(h.promise.satisfy, h.place.slice(names.length), '`::` after a usage may name the part of every such usage, or of this one');
  // The parts from the outermost one down to `at`: what is promised of one of them, by a path through `at`, is promised here. What
  // selects a variant (`part :>> eng = eng::big;`) is that part by another name, which `Promises.of` does not follow.
  const chain = [root];
  for (const n of names) chain.push(featureIn(model, chain[chain.length - 1]!, n) ?? at);
  const fromAt = (p: WrittenPromise): string[] | undefined => {
    const path = p.path.map((step) => effectiveNameOf(model, step) ?? '');
    const k = chain.findIndex((el, i) => isOfKind(model, el, p.holder.id) && names.slice(i).every((n, j) => path[j] === n));
    return k < 0 ? undefined : path.slice(names.length - k);
  };
  for (const s of new Set([...holding.open, ...holding.openOfItself])) {
    const paths = promises.written.flatMap((p) => (p.satisfy === s ? [fromAt(p)] : []));
    if (paths.length > 0 && paths.every((path) => path !== undefined)) for (const path of paths) place(s, path!);
    else placed.push({ satisfy: s, why: 'which part satisfies it is not told' });
  }
  for (const p of promises.written) {
    const i = p.holder.id === root.id ? -1 : p.path.findIndex((step) => step.id === at.id);
    if (i >= 0) place(p.satisfy, p.path.slice(i + 1).map((step) => effectiveNameOf(model, step) ?? ''));
  }
  const points = variantsOf(f);
  const pointNames = new Set(f.points.map((p) => p.name));
  const out = new Map<string, Promised>();
  for (const { satisfy, at: there, why } of placed) for (const id of satisfy.target ?? []) {
    const requirement = model.get(id);
    if (requirement === undefined) continue;
    const clauses = clausesSaidBy(model, requirement).map((said) => {
      const subject = effectiveFeatures(model, said.within).find((g) => g.attrs.requirementRole === 'subject');
      return { said, subject: subject && effectiveNameOf(model, subject) };
    });
    const part = there?.place ?? [];
    const selected = (path: readonly string[]): boolean => readsSelected(model, at, path, points);
    // One that is not read is of the part it is asked of, whatever name that has in it.
    const isAsked = ({ said, subject }: Promised['clauses'][number]): boolean =>
      (said.refused !== undefined && selected(part)) || tokensOf(said.refused === undefined ? said.text : String(said.clause.attrs.expression ?? '')).some((t) => {
        if (t.is !== 'name' || WORDS.has(t.text)) return false;
        const [first, ...rest] = partsOf(t.text).map((n) => unquoteName(n)!);
        return (first === subject && selected([...part, ...rest])) || (said.refused !== undefined && [first!, ...rest].some((n) => pointNames.has(n)));
      });
    if (there !== undefined && !(clauses.length === 0 ? selected(part) : clauses.some(isAsked))) continue;
    const { sourceChain, sourceRef } = satisfy.attrs;
    const source = model.get(satisfy.source?.[0] ?? '');
    const by = [sourceChain, sourceRef, satisfy.attrs.sourceSpelled, source && effectiveNameOf(model, source)].find((x) => typeof x === 'string');
    const body = bodySays(model, satisfy) ? 'what the body of its `satisfy` says is not read' : undefined;
    const key = JSON.stringify([satisfy.id, part, there?.variants]);
    if (out.has(key)) continue;
    out.set(key, {
      satisfy,
      name: `${effectiveNameOf(model, requirement) ?? '<anonymous>'} (satisfied by ${by ?? 'what holds it'})`,
      text: clauses.map((c) => String(c.said.clause.attrs.expression ?? c.said.text).replace(/\s+/g, ' ').trim()).join(' and '),
      clauses,
      place: part,
      variants: there?.variants ?? [],
      ...(why ?? body) === undefined ? {} : { why: (why ?? body)! },
    });
  }
  return [...out.values()];
}

/** What a part is said to satisfy, in one configuration: all it assumes implies all it requires. */
function evaluatePromised(model: Model, p: Promised, sc: EvalScope, sel: Sel): ConfigurationEvaluation {
  const configuration = selText([...sc.points], sel).join(', ');
  const undecided = (reason: string, values: string[] = []): ConfigurationEvaluation => ({ configuration, word: 'UNDECIDED', values, reason });
  if (!p.variants.every((v) => [...sel.values()].some((key) => key !== null && KEY_ELEMENT(key) === v))) return { configuration, word: 'HOLDS', values: [] };
  if (p.why !== undefined) return undecided(p.why);
  if (p.clauses.length === 0) return undecided('the requirement states no constraint: a text alone is not evaluated');
  const read = p.clauses.map(({ said, subject }) => ({
    role: said.role,
    r: said.refused !== undefined ? undecided(said.refused) : evaluateText(model, said.clause.id, said.text, { ...sc, asked: { subject, place: p.place, within: model.require(said.within) } }, sel),
  }));
  const values = [...new Set(read.flatMap(({ r }) => r.values))];
  const words = (role: Said['role']): Set<string> => new Set(read.filter((x) => x.role === role).map((x) => x.r.word));
  const [assumed, required] = [words('assume'), words('require')];
  if (assumed.has('VIOLATED') || !(required.has('VIOLATED') || required.has('UNDECIDED'))) return { configuration, word: 'HOLDS', values };
  if (required.has('VIOLATED') && !assumed.has('UNDECIDED')) return { configuration, word: 'VIOLATED', values };
  return undecided(read.find(({ r }) => r.word === 'UNDECIDED')!.r.reason!, values);
}

/** One assertion or promise, read with the values a configuration has itself. */
interface OwnReading {
  kind: FamilyEvaluation['kind'];
  id: string;
  name: string;
  r: ConfigurationEvaluation;
  /** The assertion of a definition it uses. */
  row?: ConstraintRow;
}

function evaluateFamily(
  model: Model,
  owner: ElementRecord,
  f: Formula,
  judged: readonly Judged[],
  displaced: boolean,
  definitions: boolean,
  cfgs: readonly ElementRecord[],
  completeCfgs: Map<string, { name: string; sel: Sel }>,
  diags: VariabilityDiagnostic[],
  ownerName: string,
): { evaluations: FamilyEvaluation[]; own: Map<string, OwnReading[]> } {
  const out: FamilyEvaluation[] = [];
  const all: Sel[] | null = f.valid;
  // A configuration is in doubt only where another assertion is undecided in it, or one is written where this tool does not read it.
  const inDoubt = (self?: Judged) => (configuration: number): boolean => displaced || judged.some((j) => j !== self && isOpenIn(j, configuration));
  const say = (ev: FamilyEvaluation, where: string, r: ConfigurationEvaluation, doubt: boolean, anchor: string): void => {
    diags.push({
      code: VARIABILITY_CODES.configurationViolates,
      severity: doubt ? 'warning' : 'error',
      message: `${ownerName}: in ${where} the ${ev.kind} ${ev.name} is VIOLATED (${r.values.join(', ') || 'no value'})${doubt ? ' — unless a constraint that is not read excludes this configuration' : ''}`,
      elementId: anchor,
    });
  };
  const emit = (ev: FamilyEvaluation, per: readonly ConfigurationEvaluation[], doubt: (configuration: number) => boolean, anchor: string): void => {
    out.push(ev);
    for (const [i, r] of [...per.entries()].filter(([, x]) => x.word === 'VIOLATED').slice(0, 20)) say(ev, `the configuration ${selText(f.points, all![i]!).join(', ')}`, r, doubt(i), anchor);
  };
  // 1. The assertions, in every valid configuration.
  const mentions = (row: ConstraintRow): boolean => row.asserted === true || f.points.some((p) => row.text.includes(p.name));
  for (const j of judged) {
    if ((j.asserted !== undefined && j.per === undefined) || (!mentions(j.row) && !j.row.decided)) continue;
    const per = j.per ?? [];
    emit(summarise('constraint', j.row.id, nameOrText(j.row.name, j.row.text), j.row.text, per, all?.length ?? 0, inDoubt(j), all !== null), per, inDoubt(j), j.row.id);
  }
  // 2. The requirements something of the family is said to satisfy.
  const keyOf = (p: Promised): string => JSON.stringify([p.satisfy.id, p.place]);
  const ofFamily = promisedOf(model, owner, f);
  for (const p of ofFamily) {
    const per = (all ?? []).map((sel) => evaluatePromised(model, p, scopeOf(f, owner), sel));
    emit(summarise('requirement', p.satisfy.id, p.name, p.text, per, all?.length ?? 0, inDoubt(), all !== null), per, inDoubt(), p.satisfy.id);
  }
  // 3. Both in each configuration that is written, with its own values: it may replace a default of the family.
  const own = new Map<string, OwnReading[]>();
  const shared = new Set(ofFamily.map(keyOf));
  for (const cfg of cfgs) {
    const c = completeCfgs.get(cfg.id);
    const read: OwnReading[] = [];
    if (c !== undefined) {
      const sc = scopeOf(f, cfg, cfg);
      for (const { row, asserted } of judged) if (asserted === undefined) read.push({ kind: 'constraint', id: row.id, name: nameOrText(row.name, row.text), r: evaluateText(model, row.id, row.text, sc, c.sel) });
      if (definitions) read.push(...assertedInConfiguration(model, owner, f, cfg, c.name, c.sel).map(({ row, r }): OwnReading => ({ kind: 'constraint', id: row.id, name: row.name, r, row })));
      own.set(cfg.id, read);
    }
    for (const p of promisedOf(model, cfg, f)) {
      const r = c === undefined ? undefined : evaluatePromised(model, p, scopeOf(f, cfg, cfg), c.sel);
      if (r !== undefined) read.push({ kind: 'requirement', id: p.satisfy.id, name: p.name, r });
      if (shared.has(keyOf(p))) continue;
      const doubt = displaced || read.some((x) => x.kind === 'constraint' && x.r.word === 'UNDECIDED');
      const name = nameOf(model, cfg) ?? cfg.id;
      const per: ConfigurationEvaluation[] = [r ?? { configuration: name, word: 'UNDECIDED', values: [], reason: 'the configuration is not a complete valid selection' }];
      const ev = { ...summarise('requirement', p.satisfy.id, p.name, p.text, per, 1, () => doubt, true), configurationId: cfg.id };
      out.push(ev);
      if (r?.word === 'VIOLATED') say(ev, name, r, doubt, p.satisfy.id);
    }
    for (const x of read) {
      if (x.r.word !== 'VIOLATED' || (x.kind === 'requirement' && !ofFamily.some((p) => p.satisfy.id === x.id))) continue;
      diags.push({ code: VARIABILITY_CODES.configurationViolates, severity: isInDoubt(x, read, displaced) ? 'warning' : 'error', message: `${c!.name}: the ${x.kind} ${x.name} is VIOLATED (${x.r.values.join(', ')})`, elementId: cfg.id });
    }
  }
  return { evaluations: out, own };
}

/** May another assertion exclude the configuration `x` is read in, one that is not decided there or stands where this tool does not read it? */
const isInDoubt = (x: OwnReading, read: readonly OwnReading[], displaced: boolean): boolean => displaced || read.some((o) => o !== x && o.kind === 'constraint' && o.r.word === 'UNDECIDED');

/* ─────────────── explanation of a void family and of dead variants (V3) ─────────────── */

/** The satisfaction bitmask of each structural configuration, with the variants it selects; null when too large or too many constraints. */
function maskTable(f: Formula): Array<{ mask: number; keys: Set<string> }> | null {
  if (f.read.length > 30 || f.structural > 200_000) return null;
  const rows: Array<{ mask: number; keys: Set<string> }> = [];
  enumerate(f.points, (sel) => {
    let mask = 0;
    f.read.forEach((c, i) => {
      if (evalAst(c.ast, sel)) mask |= 1 << i;
    });
    rows.push({ mask, keys: new Set([...sel.values()].filter((x): x is string => x !== null)) });
  });
  return rows;
}

/** A minimal subset of the constraints that no row satisfies together (deletion filtering); [] when even none excludes every row. */
function conflictCore(masks: number[], n: number): number[] | null {
  const sat = (set: number[]): boolean => {
    const m = set.reduce((a, i) => a | (1 << i), 0);
    return masks.some((x) => (x & m) === m);
  };
  let core = Array.from({ length: n }, (_, i) => i);
  if (sat(core)) return null;
  for (const i of [...core]) {
    const t = core.filter((x) => x !== i);
    if (!sat(t)) core = t;
  }
  return core;
}

function explain(f: Formula, a: FamilyAnalysis): void {
  if (!a.established || (!a.void && a.dead.length === 0)) return;
  const table = maskTable(f);
  if (table === null) return;
  const nm = (i: number): string => nameOrText(f.read[i].row.name, f.read[i].row.text);
  if (a.void) {
    const core = conflictCore(table.map((r) => r.mask), f.read.length);
    a.voidCore = core === null ? null : core.map(nm);
    return;
  }
  for (const k of f.points.flatMap((p) => p.variants.map((v) => v.key))) {
    const label = vname(f.points, k);
    if (!a.dead.includes(label)) continue;
    const core = conflictCore(table.filter((r) => r.keys.has(k)).map((r) => r.mask), f.read.length);
    if (core !== null) a.deadWhy.push({ variant: label, killedBy: core.map(nm) });
  }
}

/**
 * Redundant constraints (the redundancy check of feature-model analysis, Benavides et al.; Thüm et al.): a read
 * constraint whose removal leaves the set of valid configurations unchanged. Claimed only for a family whose
 * enumeration is complete, that is not void (every constraint would be vacuously redundant) and whose constraints
 * are all read (an unread constraint could make a read one matter). Greedy in reverse text order, so of two
 * equivalent constraints the later one is reported and the earlier one stays.
 */
function redundantOf(f: Formula, a: FamilyAnalysis): void {
  if (!a.established || a.void || f.unread > 0 || f.valid === null || f.read.length === 0) return;
  const n = f.read.length;
  const masks = new Set<string>();
  enumerate(f.points, (sel) => {
    masks.add(f.read.map((c) => (evalAst(c.ast, sel) ? '1' : '0')).join(''));
  });
  const rows = [...masks];
  const active = new Set<number>(Array.from({ length: n }, (_, i) => i));
  const found: number[] = [];
  for (let i = n - 1; i >= 0; i--) {
    // Dropping i changes the family iff some structural configuration holds every other active constraint but not i.
    const matters = rows.some((r) => r[i] === '0' && [...active].every((j) => j === i || r[j] === '1'));
    if (!matters) {
      active.delete(i);
      found.push(i);
    }
  }
  a.redundant = found.sort((x, y) => x - y).map((i) => nameOrText(f.read[i].row.name, f.read[i].row.text));
}

/* ───────────────────────────────── driver ──────────────────────────────── */

function constraintsOf(model: Model, owner: ElementRecord, points: VariabilityPoint[]): { rows: ConstraintRow[]; read: Formula['read'] } {
  const rows: ConstraintRow[] = [];
  const read: Formula['read'] = [];
  for (const c of members(model, owner.id)) {
    if (c.eClass !== 'ConstraintUsage' || c.attrs.requirementRole !== 'assert') continue;
    const name = c.declaredName ?? '<anonymous>';
    const text = typeof c.attrs.expression === 'string' ? (c.attrs.expression as string).replace(/\s+/g, ' ').trim() : '';
    const row: ConstraintRow = { id: c.id, name, text, read: false };
    rows.push(row);
    try {
      if (c.attrs.negated === true || c.attrs.isNegated === true) throw new Refuse('is a negated assertion');
      if (text === '') throw new Refuse('has no expression body');
      const why = unreadCall(model, c.id);
      if (why !== undefined) throw new Refuse(`says what this tool does not read: ${why}`);
      if (!points.some((p) => text.includes(p.name))) throw new Refuse('mentions no variation point of this owner (not a selection constraint)');
      const ast = resolveAst(parseConstraint(text), points);
      row.read = true;
      read.push({ row, ast });
    } catch (e) {
      if (!(e instanceof Refuse)) throw e;
      row.reason = e.message;
    }
  }
  return { rows, read };
}

/**
 * The constraints that name one of the owner's points but are written OUTSIDE the owner's own body, in one of
 * the five placements this profile does not read. Before this scan such a clause was silently ignored, so the
 * family reported HOLDS over a constraint it never applied — the silent pass the exit-2 contract exists to
 * prevent. Reading only the owner's direct `assert` members is a profile limit, not a clause violation: the
 * positions are legal SysML (§7.6.7; informative Annex A.12 gives one owner-body form and no placement rule).
 *
 * Candidates: every non-library constraint with a body that names one of the owner's points (`f.points` names,
 * as a whole token — the points the family is over, nested points included) and is not one of the owner's
 * direct `assert` members (exactly what `constraintsOf` consumes; a direct `require`/`assume` member stays in).
 * Each owner scans for itself, so a clause its own superset owner reads can still be displaced for an enclosing
 * owner — "at most once per owner" is the invariant, not "at most once in the model".
 *
 * The placement is classified over the constraint's ancestor chain (immediate owner first), first match wins:
 * (1) an ancestor is one of this owner's configurations → configuration-body, withholding that configuration's
 * verdict; (2) an ancestor is a variant of one of the owner's points → variant-body; (3) an ancestor of the owner
 * is on that chain and the clause is not inside the owner → enclosing-element, naming the immediate owner when
 * it is that ancestor and the nearest enclosing element otherwise (a clause in a sibling part, or in any other
 * subtree of an enclosing element, is outside the owner's body too); (4) the chain passes strictly below the
 * owner → nested-element; (5) the immediate owner IS the owner and the clause is not an `assert` — a
 * `require`/`assume` clause or a plain `constraint` usage → require-assume. Also: a configuration check by the
 * immediate owner alone would miss a clause one level inside a configuration, so it walks the whole chain.
 *
 * A clause of a requirement is no constraint of the family, and is asked of each configuration a `satisfy` says meets it
 * ({@link promisedOf}); where one names something else by a path that is not followed, the clause stays in.
 *
 * The classification is TOTAL: a clause outside the owner's chain and outside its subtree (another root package,
 * a root-level assertion) is still reported as enclosing-element with its holder named — the file's root
 * namespace where the clause has no owning element to name. The architecture plan's
 * §B.2 wrote "else skip" for that class; the row note, this header and the USER-GUIDE promise that every other
 * body or placement is reported, and a skipped clause that names a point is a SILENT PASS — the exact failure
 * this scan exists to remove. The universal claim wins (S4 review finding F1; coordinator's ruling).
 */
function displacedConstraints(
  model: Model,
  owner: ElementRecord,
  points: VariabilityPoint[],
  cfgs: ElementRecord[],
  allConstraints: ElementRecord[],
  formula: () => Formula,
): DisplacedConstraint[] {
  const pointIds = new Set(points.map((p) => p.id));
  const direct = new Set(
    members(model, owner.id)
      .filter((c) => c.eClass === 'ConstraintUsage' && c.attrs.requirementRole === 'assert')
      .map((c) => c.id),
  );
  const names = new Set(points.map((p) => p.name));
  if (names.size === 0) return [];
  const cfgIds = new Set(cfgs.map((c) => c.id));
  const variants = new Set(points.flatMap((p) => p.variants.map((v) => KEY_ELEMENT(v.key))));
  const enclosing = new Set(model.ancestors(owner.id).map((a) => a.id));
  const qname = (e: ElementRecord | undefined): string => (e === undefined ? '' : model.qualifiedName(e.id) || e.declaredName || e.id);
  // What a requirement requires restricts nothing by itself: it is said of what a `satisfy` names, and asked there.
  const requirementHolds = (c: ElementRecord): boolean => (c.attrs.requirementRole === 'require' || c.attrs.requirementRole === 'assume') && /^(Requirement|Concern|Viewpoint)/.test(model.get(c.ownerId ?? '')?.eClass ?? '');
  let unasked: Set<ElementId> | undefined;
  const askedWhereSatisfied = (c: ElementRecord): boolean => {
    if (unasked === undefined) {
      const f = formula();
      const asked = new Set([owner, ...cfgs].flatMap((at) => promisedOf(model, at, f).map((p) => p.satisfy.id)));
      unasked = new Set(model.ofKind('Satisfy').filter((s) => !isLibrary(s) && !asked.has(s.id))
        .flatMap((s) => (s.target ?? []).flatMap((id) => (model.get(id) === undefined ? [] : clausesSaidBy(model, model.require(id)).map((said) => said.clause.id)))));
    }
    return !unasked.has(c.id);
  };
  const out: DisplacedConstraint[] = [];
  for (const c of allConstraints) {
    if (direct.has(c.id)) continue;
    const text = typeof c.attrs.expression === 'string' ? (c.attrs.expression as string).replace(/\s+/g, ' ').trim() : '';
    const tokens = new Set(text.split(/[^A-Za-z0-9_]+/));
    if (![...names].some((n) => tokens.has(n)) || namesOthers(model, c, text, names, pointIds)) continue;
    if (requirementHolds(c) && askedWhereSatisfied(c)) continue;
    const name = c.declaredName ?? '<anonymous>';
    const chain = model.ancestors(c.id).filter((a) => a.attrs.isFile !== true); // immediate owner first
    const cfg = chain.find((e) => cfgIds.has(e.id));
    if (cfg !== undefined) {
      out.push({
        id: c.id,
        name,
        text,
        placement: 'configuration-body',
        scope: 'configuration',
        configurationId: cfg.id,
        holder: qname(cfg),
        reason: `it is written in the body of the configuration ${qname(cfg)}, not in the superset owner's body: that configuration is given no verdict over it`,
      });
      continue;
    }
    const variant = chain.find((e) => variants.has(e.id));
    if (variant !== undefined) {
      out.push({
        id: c.id,
        name,
        text,
        placement: 'variant-body',
        scope: 'family',
        holder: qname(variant),
        reason: `it is written in the body of the variant ${qname(variant)}, not in the superset owner's body: the analyses treat it as absent, so the family count is an upper bound`,
      });
      continue;
    }
    const below = chain.findIndex((e) => e.id === owner.id);
    // Any element of the constraint's ancestor chain that is an ancestor of the owner: a clause written in a
    // sibling, a cousin or any other subtree of an enclosing element is outside the owner's body too. The
    // immediate-owner check alone missed a clause nested inside such an element (a sibling part), which then left
    // a silent HOLDS over a clause the profile never applied. A clause INSIDE the owner is not enclosing (checks
    // 4 and 5 own those), so the chain must not contain the owner.
    const enclosingAt = below < 0 ? chain.find((e) => enclosing.has(e.id)) : undefined;
    if (enclosingAt !== undefined) {
      const direct = c.ownerId !== null && enclosing.has(c.ownerId);
      const holder = direct ? model.get(c.ownerId!) : chain[0]!;
      out.push({
        id: c.id,
        name,
        text,
        placement: 'enclosing-element',
        scope: 'family',
        holder: qname(holder),
        reason: direct
          ? `it is written on the enclosing element ${qname(holder)}, not in the superset owner's body: the analyses treat it as absent, so the family count is an upper bound`
          : `it is written in the body of ${qname(holder)}, which is outside the superset owner's body and not below it: the analyses treat it as absent, so the family count is an upper bound`,
      });
      continue;
    }
    if (below > 0) {
      const holder = chain[0]!;
      out.push({
        id: c.id,
        name,
        text,
        placement: 'nested-element',
        scope: 'family',
        holder: qname(holder),
        reason: `it is written in the nested element ${qname(holder)}, not in the superset owner's body: the analyses treat it as absent, so the family count is an upper bound`,
      });
      continue;
    }
    if (c.ownerId === owner.id) {
      const role = c.attrs.requirementRole;
      out.push({
        id: c.id,
        name,
        text,
        placement: 'require-assume',
        scope: 'family',
        reason:
          role === 'require' || role === 'assume'
            ? `it is a \`${role}\` clause of the owner, not an \`assert\`: the analyses treat it as absent, so the family count is an upper bound`
            : `it is a plain \`constraint\` usage in the owner's body, not an \`assert constraint\`: the analyses treat it as absent, so the family count is an upper bound`,
      });
      continue;
    }
    // Total classification: a clause outside the owner's body in an element that is neither on its ancestor
    // chain nor below it (another root package, or a root-level clause) is still reported, not skipped — the row
    // note promises that every other body or placement is reported, and skipping it would leave the silent HOLDS
    // this scan exists to remove. The element that holds the clause is named in the reason. A clause written at
    // the file's root namespace has no such element at all (`ancestors` is empty), so the root namespace is
    // named instead and `holder` stays absent: a raw `qname(undefined)` prints `the body of ,` on both surfaces
    // and makes `--json` emit `"holder": ""`.
    if (below < 0) {
      const holder = chain[0];
      out.push({
        id: c.id,
        name,
        text,
        placement: 'enclosing-element',
        scope: 'family',
        holder: holder === undefined ? undefined : qname(holder),
        reason:
          holder === undefined
            ? "it is written at the file's root namespace, outside the superset owner's body: the analyses treat it as absent, so the family count is an upper bound"
            : `it is written in the body of ${qname(holder)}, outside the superset owner's body: the analyses treat it as absent, so the family count is an upper bound`,
      });
    }
  }
  return out;
}

/**
 * Is every name of `text`, the body of `c`, that is spelled like a point of the family (`names`) another thing's? A Truck has an `engine`
 * as a Car has, and its rules say nothing of the Car. A name that is not followed to an end may be the point.
 */
function namesOthers(model: Model, c: ElementRecord, text: string, names: ReadonlySet<string>, points: ReadonlySet<string>): boolean {
  const isPoint = (f: ElementRecord): boolean => [f, ...redefinedClosure(model, f)].some((g) => points.has(g.id) || (g.ownerId !== null && points.has(g.ownerId)));
  return tokensOf(text).every((t) => {
    if (t.is !== 'name' || WORDS.has(t.text)) return true;
    const path = partsOf(t.text).map((n) => unquoteName(n)!);
    if (!path.some((n) => names.has(n))) return true;
    let at = resolveFullName(model, partsOf(t.text)[0]!, c.ownerId);
    for (const [i, n] of path.entries()) {
      if (i > 0 && at !== undefined) at = featureIn(model, at, n) ?? members(model, at.id).find((m) => nameOf(model, m) === n);
      if (at === undefined || isPoint(at)) return false;
    }
    return true;
  });
}

/** What is asserted of a connection outside the owner and its configurations that connects something through one of the owner's points. */
function displacedConnections(model: Model, owner: ElementRecord, points: VariabilityPoint[], cfgs: ElementRecord[]): DisplacedConstraint[] {
  const around = new Set([owner, ...generalizationsOf(model, owner.id), ...cfgs].map((e) => e.id));
  return assertedOutside(model, around, new Set(points.map((p) => p.name))).flatMap(({ usage, path, assertions }) => {
    const at = model.qualifiedName(usage.id) || usage.id;
    return assertions.map((c): DisplacedConstraint => {
      const text = String(c.attrs.expression).replace(/\s+/g, ' ').trim();
      return {
        id: c.id,
        name: `${nameOrText(c.declaredName ?? '<anonymous>', text)} in ${at}`,
        text,
        placement: 'enclosing-element',
        scope: 'family',
        holder: at,
        reason: `it is asserted of ${at}, which connects \`${path}\` and stands outside the superset owner's body: the analyses treat it as absent, so the family count is an upper bound`,
      };
    });
  });
}

/**
 * The selection constraints this analysis decides, by constraint id, each with
 * the sentence that states its verdict per configuration. The model checker
 * (`constraint-violation`, `target-by-specialisation`) cannot evaluate a body
 * over variant references (`engine == engine::e4`): it names the verdict this
 * analysis gives instead of reporting the constraint as unevaluated beside a
 * report that decides it. Only a constraint read here (all of its body
 * understood) of an owner read here is listed; any other keeps the checker's
 * own note. Memoised per model revision.
 */
const decidedCache = new WeakMap<Model, { rev: number; map: Map<string, string> }>();
export function decidedSelectionConstraints(model: Model): Map<string, string> {
  const hit = decidedCache.get(model);
  if (hit !== undefined && hit.rev === model.rev) return hit.map;
  const map = new Map<string, string>();
  if (model.all().some((e) => e.attrs.isVariant === true && !isLibrary(e))) {
    for (const o of variabilityReport(model).owners) {
      if (o.status !== 'read') continue;
      for (const c of o.constraints) {
        if (!c.read) continue;
        const per = o.configurations.map((cfg) => {
          const short = cfg.name.split('::').pop() ?? cfg.name;
          const word =
            cfg.status === 'violated'
              ? cfg.violatedIds?.includes(c.id)
                ? 'VIOLATED'
                : 'HOLDS'
              : cfg.status === 'holds'
                ? 'HOLDS'
                : cfg.status === 'holds-over-read-constraints'
                  ? 'HOLDS over the constraints read'
                  : cfg.status === 'invalid'
                    ? 'INVALID selection'
                    : cfg.status === 'partial'
                      ? 'PARTIAL'
                      : 'NOT EVALUATED';
          return `${short} ${word}`;
        });
        map.set(
          c.id,
          `a selection constraint over the variation points of ${o.name}, decided per configuration by \`sysprose variability\`: ${per.length > 0 ? per.join(', ') : 'no configuration is written'}`,
        );
      }
    }
  }
  decidedCache.set(model, { rev: model.rev, map });
  return map;
}

/** One read family's valid configurations, kept beside the report for the rules that ask which configurations select a variant. */
interface FamilyConfigs {
  variantIds: Set<string>;
  valid: Sel[];
  points: VariabilityPoint[];
}
/** A family whose enumeration was cut at the cap: kept so a satisfiability question can still be decided. */
interface CutFamily {
  /** Constraints not read: the search then ranges over a superset, so its witness could be invalid (nothing decided). */
  unread: number;
  variantIds: Set<string>;
  points: VariabilityPoint[];
  read: Formula['read'];
}
const familyCache = new WeakMap<Model, { rev: number; list: FamilyConfigs[]; cut: CutFamily[] }>();

/**
 * For a family whose enumeration was cut at the cap and that holds all of `variantIds`: is there a valid configuration
 * selecting every one of them (`witness`, as `point = variant` text), and does every valid configuration select them
 * (`every`)? Decided by an exact search over the constraints read; `null` when no cut family holds the variants, when
 * the search runs out of budget; `'excluded'` when the search proves no valid configuration selects them all.
 * `every` is only set when a witness exists, so an empty family is never read as "every".
 */
export function solveCutFamily(model: Model, variantIds: string[]): { witness: string[]; every: boolean } | 'excluded' | null {
  if (variantIds.length === 0) return null;
  return solveCutAny(model, [variantIds]);
}

/**
 * Like `solveCutFamily` for a disjunction: is there a valid configuration selecting every variant of AT LEAST ONE of
 * the `groups` (`witness`), and does every valid configuration do so (`every`)? Same answers and fences (`null` on an
 * unread constraint, an unknown variant, no cut family holding every variant, or budget; `'excluded'` when no valid
 * configuration selects any group completely). Every group must be non-empty.
 */
export function solveCutAny(model: Model, groups: string[][]): { witness: string[]; every: boolean } | 'excluded' | null {
  if (groups.length === 0 || groups.some((g) => g.length === 0)) return null;
  const all = [...new Set(groups.flat())];
  model = familyReading(model); // what the families are kept under
  let hit = familyCache.get(model);
  if (hit === undefined || hit.rev !== model.rev) {
    variabilityReport(model);
    hit = familyCache.get(model);
  }
  if (hit === undefined) return null;
  for (const fam of hit.cut) {
    if (!all.every((v) => fam.variantIds.has(v))) continue;
    if (fam.unread > 0) return null;
    const atomOf = (v: string): Ast | null => {
      const pv = fam.points.flatMap((p) => p.variants.map((x) => ({ p, x }))).find((q) => q.x.key.slice(q.x.key.indexOf('/') + 1) === v);
      return pv ? { k: 'atom', point: pv.p.id, variant: pv.x.key } : null;
    };
    const conj: Ast[] = [];
    for (const g of groups) {
      const atoms = g.map(atomOf);
      if (atoms.some((x) => x === null)) return null;
      const as = atoms as Ast[];
      conj.push(as.length === 1 ? as[0]! : { k: 'op', op: 'and', args: as });
    }
    const orOf = (cs: Ast[]): Ast => (cs.length === 1 ? cs[0]! : { k: 'op', op: 'or', args: cs });
    // The witness is searched in batches of groups (the first batch with a model gives it); every batch unsat = no valid
    // configuration selects any group. A batch that is undecided leaves the rest to be tried, but never reads as unsat.
    const BATCH = 200;
    let yes: ReturnType<typeof solveSel> | null = null;
    let undecided = false;
    for (let i = 0; i < conj.length; i += BATCH) {
      const r = solveSel(fam.points, fam.read, orOf(conj.slice(i, i + BATCH)));
      if (r.status === 'sat') {
        yes = r;
        break;
      }
      if (r.status !== 'unsat') undecided = true;
    }
    if (yes === null) return undecided ? null : 'excluded';
    if (yes.status !== 'sat') return null;
    const no = solveSel(fam.points, fam.read, { k: 'not', a: orOf(conj) });
    if (no.status === 'unknown') return null;
    return { witness: selText(fam.points, yes.sel), every: no.status === 'unsat' };
  }
  return null;
}

/**
 * Which valid configurations select every one of the variants `variantIds`? Answered from the V4 enumeration
 * (it reads the family constraints). `null` when no family read here holds all those variants, or when the
 * enumeration was cut at the cap: nothing is claimed then. Otherwise `total` valid configurations (over the
 * constraints read; constraints not read could only remove more) and the `selecting` ones as `point = variant` lists.
 */
export function configurationsSelecting(model: Model, variantIds: string[]): { total: number; selecting: string[][] } | null {
  if (variantIds.length === 0) return null;
  model = familyReading(model); // what the families are kept under
  let hit = familyCache.get(model);
  if (hit === undefined || hit.rev !== model.rev) {
    variabilityReport(model);
    hit = familyCache.get(model);
  }
  if (hit === undefined) return null;
  for (const fam of hit.list) {
    if (!variantIds.every((v) => fam.variantIds.has(v))) continue;
    const selecting = fam.valid.filter((s) => variantIds.every((v) => [...s.values()].some((k) => k !== null && k.slice(k.indexOf('/') + 1) === v)));
    return { total: fam.valid.length, selecting: selecting.map((s) => selText(fam.points, s)) };
  }
  return null;
}

/** The variants (usages marked `variant`) a feature sits in, innermost first, itself included: what must be selected for it to exist. */
export function variantGuard(model: Model, el: ElementRecord): ElementRecord[] {
  const out: ElementRecord[] = [];
  const seen = new Set<string>();
  let cur: ElementRecord | undefined = el;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    if (cur.attrs.isVariant === true && isKindOf(cur.eClass, 'Usage')) out.push(cur);
    cur = cur.ownerId !== null ? model.get(cur.ownerId) : undefined;
  }
  return out;
}

/**
 * Every valid configuration of the read family holding all of `variantIds`, as the set of variant ids it selects and its
 * `point = variant` text. `null` when no family read here holds all those variants or the enumeration was cut (nothing
 * is claimed then). Lets a rule judge a property per configuration rather than only for the ones selecting given variants.
 */
export function familyConfigurations(model: Model, variantIds: string[]): { kept: Set<string>; label: string[] }[] | null {
  if (variantIds.length === 0) return null;
  model = familyReading(model); // what the families are kept under
  let hit = familyCache.get(model);
  if (hit === undefined || hit.rev !== model.rev) {
    variabilityReport(model);
    hit = familyCache.get(model);
  }
  if (hit === undefined) return null;
  for (const fam of hit.list) {
    if (!variantIds.every((v) => fam.variantIds.has(v))) continue;
    return fam.valid.map((s) => ({
      kept: new Set([...s.values()].filter((k): k is string => k !== null).map((k) => k.slice(k.indexOf('/') + 1))),
      label: selText(fam.points, s),
    }));
  }
  return null;
}

/** An owner with the answer of the family, of each configuration and of each constraint and requirement in them. */
export type AnsweredOwner = Omit<OwnerReport, 'configurations' | 'evaluations'> & {
  configurations: (ConfigurationReport & Answered)[];
  evaluations: (FamilyEvaluation & Answered)[];
} & Answered;

export type AnsweredVariabilityReport = Omit<VariabilityReport, 'owners'> & { owners: AnsweredOwner[]; answers: AnswerCounts };

export function variabilityReport(model: Model): AnsweredVariabilityReport {
  const reading = familyReading(model);
  const report = variabilityRead(reading);
  const owners = report.owners.map((o) => ({
    ...o,
    configurations: answered(
      o.configurations.map((c) => (c.evaluated === undefined ? c : { ...c, evaluated: answered(c.evaluated, answerOfEvaluationIn) })),
      answerOfConfiguration,
    ),
    evaluations: answered(o.evaluations.map((e) => ({ ...e, items: answered(e.items, answerOfEvaluationIn) })), answerOfEvaluation),
    ...answerOfFamily(o),
  }));
  const rows = owners.flatMap((o) => [o, ...o.configurations, ...o.evaluations]);
  return asReported(reading, { ...report, owners, answers: answerCounts('variability', rows) });
}

function variabilityRead(model: Model): VariabilityReport {
  const families: FamilyConfigs[] = [];
  const cutFamilies: CutFamily[] = [];
  const owners: OwnerReport[] = [];
  const diagnostics: VariabilityDiagnostic[] = [];
  // Every constraint with a body, collected once for the per-owner displaced scan (which only runs for owners
  // that directly hold a point, so the 637-model corpus and v9 pay nothing).
  const allConstraints = model.all().filter((c) => !isLibrary(c) && c.eClass === 'ConstraintUsage' && typeof c.attrs.expression === 'string' && (c.attrs.expression as string).trim() !== '');
  const assertions = allConstraints.filter(isAssertion);
  // Points this profile does not read, stated rather than passed over as "no variation point":
  // - a variation usage that redefines an inherited usage (`variation part :>> engine { … }`), legal by §8.3.6.4
  //   validateUsageVariationSpecialization when the redefined usage is not a variation;
  // - a usage typed by an enumeration definition, which is always a variation whose enumerated values are its
  //   variants (§7.8, §8.3.8 validateEnumerationDefinitionIsVariation), in an owner a constraint reads it in.
  const fenced = new Map<string, string[]>();
  const fence = (ownerId: string | null, why: string): void => {
    if (ownerId === null) return;
    fenced.set(ownerId, [...(fenced.get(ownerId) ?? []), why]);
  };
  for (const e of model.all()) {
    if (isLibrary(e) || !isUsage(e) || insideVariant(model, e)) continue;
    const q = (): string => model.qualifiedName(e.id) || e.declaredName || nameOf(model, e) || e.id;
    if (e.attrs.isVariation === true && !isVariantUsage(e) && isRedefinition(model, e)) {
      fence(e.ownerId, `${q()}: a variation that redefines an inherited usage is a variation point (SysML v2 §8.3.6.4), and this profile does not read one`);
    }
    const en = targets(model, e.id, 'FeatureTyping').find((t) => t.eClass === 'EnumerationDefinition' && !isLibrary(t));
    if (en !== undefined && e.ownerId !== null) {
      const nm = e.declaredName ?? nameOf(model, e);
      const read = nm !== null && members(model, e.ownerId).some((c) => c.eClass === 'ConstraintUsage' && typeof c.attrs.expression === 'string' && new RegExp(`\\b${nm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(c.attrs.expression as string));
      if (read) fence(e.ownerId, `${q()}: typed by the enumeration ${en.declaredName}, which is a variation whose values are its variants (SysML v2 §7.8, §8.3.8), and this profile does not read an enumeration as a variation point`);
    }
  }
  for (const [ownerId, reasons] of fenced) {
    const o = model.get(ownerId);
    if (o === undefined || members(model, ownerId).some((c) => isPointUsage(model, c))) continue;
    const name = model.qualifiedName(ownerId) || o.declaredName || ownerId;
    owners.push({ id: ownerId, name, status: 'not-read', reasons, points: [], constraints: [], displaced: [], analysis: null, configurations: [], evaluations: [], behaviour: { machines: [], supersetOnly: [], noMachine: [] } });
    for (const r of reasons) diagnostics.push({ code: VARIABILITY_CODES.ownerNotRead, severity: 'info', message: `${name} is not read as a variability model — ${r}`, elementId: ownerId });
  }
  for (const e of model.all()) {
    if (isLibrary(e) || !(isUsage(e) || isDefinition(e)) || insideVariant(model, e)) continue;
    if (!members(model, e.id).some((c) => isPointUsage(model, c))) continue;
    const name = model.qualifiedName(e.id) || e.declaredName || e.id;
    const { points, reasons } = extractPoints(model, e);
    reasons.push(...(fenced.get(e.id) ?? []));
    if (reasons.length > 0) {
      owners.push({ id: e.id, name, status: 'not-read', reasons, points: [], constraints: [], displaced: [], analysis: null, configurations: [], evaluations: [], behaviour: { machines: [], supersetOnly: [], noMachine: [] } });
      for (const r of reasons) diagnostics.push({ code: VARIABILITY_CODES.ownerNotRead, severity: 'info', message: `${name} is not read as a variability model — ${r}`, elementId: e.id });
      continue;
    }
    const { rows, read } = constraintsOf(model, e, points);
    // Most families assert nothing but in their own body.
    const asserts = assertions.some((c) => c.ownerId !== e.id);
    // A clause over one of the points written outside the owner's body is not read: report it (never a silent
    // HOLDS), withhold the configuration it is written in, and make the family count an upper bound.
    const cfgs = configurationsOf(model, e);
    const displaced = displacedConstraints(model, e, points, cfgs, allConstraints, () => buildFormula(points, read, 0));
    if (asserts) displaced.push(...displacedConnections(model, e, points, cfgs));
    const outside = displaced.filter((d) => d.scope === 'family').length;
    const f = buildFormula(points, read, outside);
    const judged = judgedIn(model, e, f, rows, asserts);
    for (const r of rows.filter((x) => !x.read && x.decided !== true)) {
      diagnostics.push({ code: VARIABILITY_CODES.constraintNotRead, severity: 'info', message: `${name}: the constraint ${r.name} is not read as a choice between variants — it ${r.reason}; the configurations are counted without it`, elementId: r.id });
    }
    for (const d of displaced) {
      diagnostics.push({ code: VARIABILITY_CODES.constraintNotRead, severity: 'info', message: `${name}: the constraint ${d.name} is not read — ${d.reason}`, elementId: d.id });
    }
    const withheld = new Set(displaced.flatMap((d) => (d.configurationId === undefined ? [] : [d.configurationId])));
    const excluded = points.filter((p) => !p.configurable);
    for (const p of excluded) {
      diagnostics.push({ code: VARIABILITY_CODES.noVariants, severity: 'warning', message: `${p.qualifiedName} is a variation with no variants: no selection can configure it; it is left out of the formula and the analyses range over the other points`, elementId: p.id });
    }
    const analysis = analyse(f, excluded.map((p) => p.name));
    if (f.valid !== null) families.push({ variantIds: new Set(points.flatMap((p) => p.variants.map((v) => v.key.slice(v.key.indexOf('/') + 1)))), valid: f.valid, points: f.points });
    if (f.valid === null) cutFamilies.push({ unread: f.unread, variantIds: new Set(points.flatMap((p) => p.variants.map((v) => v.key.slice(v.key.indexOf('/') + 1)))), points: f.points, read: f.read });
    if (analysis.established) explain(f, analysis);
    redundantOf(f, analysis);
    const connBreaks = connectionChecker(model, e);
    const flowBreaks = flowChecker(model, e);
    const breaksOf = (sel: Sel): ConnectionBreakBase[] => [...connBreaks(sel), ...flowBreaks.breaks(sel)];
    if (analysis.established && f.valid !== null) {
      for (const sel of f.valid) {
        for (const b of breaksOf(sel)) analysis.connectionBroken.push({ configuration: selText(f.points, sel).join(', '), ...b });
      }
      for (const b of analysis.connectionBroken.slice(0, 50)) diagnostics.push({ code: VARIABILITY_CODES.connectionBroken, severity: 'error', message: `${name}: in the configuration ${b.configuration} the ${b.kind ?? 'connection'} ${b.connector} breaks — ${b.why}`, elementId: e.id });
    }
    for (const n of flowBreaks.notRead()) diagnostics.push({ code: VARIABILITY_CODES.flowNotRead, severity: 'info', message: `${name}: the flow ${n.connector} is not read per configuration — ${n.why}`, elementId: e.id });
    if (!analysis.established) {
      diagnostics.push({ code: VARIABILITY_CODES.notEstablished, severity: 'warning', message: `${name}: family analyses not established — ${analysis.reason}`, elementId: e.id });
    } else {
      if (analysis.void) diagnostics.push({ code: VARIABILITY_CODES.void, severity: 'warning', message: `${name}: VOID — no configuration satisfies the variation structure and the selection constraints (AO10)${analysis.voidCore === null ? '' : analysis.voidCore.length === 0 ? '; the variation structure alone admits none' : `; conflicting constraints (a minimal set): ${analysis.voidCore.join(', ')}`}`, elementId: e.id });
      for (const d of analysis.dead) diagnostics.push({ code: VARIABILITY_CODES.deadVariant, severity: 'warning', message: `${name}: the variant ${d} is dead — no valid configuration selects it (AO14)${analysis.void ? '' : (w => w ? `; killed by ${w.killedBy.join(', ') || 'the variation structure'}` : '')(analysis.deadWhy.find((x) => x.variant === d))}`, elementId: e.id });
      for (const p of analysis.falseOptional) diagnostics.push({ code: VARIABILITY_CODES.falseOptional, severity: 'warning', message: `${name}: the optional point ${p} is selected in every valid configuration (AO15)`, elementId: e.id });
      for (const c of analysis.redundant) diagnostics.push({ code: VARIABILITY_CODES.redundantConstraint, severity: 'info', message: `${name}: the constraint ${c} is redundant — removing it leaves the valid configurations unchanged (V3)`, elementId: e.id });
      diagnostics.push({ code: VARIABILITY_CODES.family, severity: 'info', message: `${name}: ${analysis.exact ? '' : 'at most '}${analysis.valid} valid configuration(s) of ${analysis.structural} structural (AO12)`, elementId: e.id });
    }
    const completeCfgs = new Map<string, { name: string; sel: Sel }>();
    const cfgReports = configurations(model, e, f, diagnostics, breaksOf, completeCfgs, cfgs, withheld);
    const { evaluations, own } = evaluateFamily(model, e, f, judged, outside > 0, asserts, cfgs, f.valid === null ? new Map() : completeCfgs, diagnostics, name);
    // One that is already reported as not read is not reported again under another name.
    const reported = new Set(displaced.map((d) => d.id));
    for (const rep of cfgReports) {
      const read = own.get(rep.id);
      if (read === undefined) continue;
      rep.evaluated = read.map(({ kind, id, name, r }) => ({ kind, id, name, word: r.word, values: r.values, ...(r.reason !== undefined ? { reason: r.reason } : {}) }));
      const broken = read.filter((x) => x.r.word === 'VIOLATED' && !isInDoubt(x, read, outside > 0));
      if (broken.length > 0) {
        rep.status = 'violated';
        rep.violated = broken.map((c) => c.name);
        rep.violatedIds = broken.map((c) => c.id);
      } else if (rep.status === 'holds' || rep.status === 'holds-over-read-constraints') {
        rep.status = outside > 0 || read.some((x) => x.r.word !== 'HOLDS') ? 'holds-over-read-constraints' : 'holds';
      }
      for (const { row, r } of read) {
        // Undecided in the family too, it is listed there, and the configuration holds over the constraints read.
        if (row === undefined || r.word !== 'UNDECIDED' || reported.has(row.id) || rows.some((x) => x.id === row.id && x.name === row.name && x.decided !== true)) continue;
        const reason = `a definition that the configuration ${rep.name} uses asserts it, and it is not evaluated here: ${r.reason ?? 'it is undecided'}`;
        displaced.push({ id: row.id, name: row.name, text: row.text, placement: 'configuration-body', scope: 'configuration', configurationId: rep.id, holder: rep.name, reason });
        diagnostics.push({ code: VARIABILITY_CODES.constraintNotRead, severity: 'info', message: `${name}: the constraint ${row.name} is not read — ${reason}`, elementId: row.id });
        if (rep.status !== 'holds' && rep.status !== 'holds-over-read-constraints') continue;
        rep.status = 'not-evaluated';
        rep.note = `the constraint ${row.name} is not read in this configuration: no verdict is given over it`;
      }
    }
    const behaviour = behaviourOf(model, e, f, name, diagnostics);
    owners.push({ id: e.id, name, status: 'read', reasons: [], points, constraints: rows, displaced, analysis, configurations: cfgReports, evaluations, behaviour });
  }
  familyCache.set(model, { rev: model.rev, list: families, cut: cutFamilies });
  const count = (s: VariabilitySeverity): number => diagnostics.filter((d) => d.severity === s).length;
  const verdict = verdictOf(owners);
  return { owners, diagnostics, summary: { errors: count('error'), warnings: count('warning'), infos: count('info') }, cap: VARIABILITY_CAP, verdict, exitCode: exitCodeOf(owners, verdict) };
}

/**
 * The verdict figures. A dead variant and a false-optional point are findings
 * (warnings) and are deliberately NOT counted here: they say something about
 * the family's design, not that a configuration is wrong, so they never move
 * the exit code.
 */
function verdictOf(owners: OwnerReport[]): VariabilityVerdictCounts {
  const v: VariabilityVerdictCounts = { holds: 0, invalid: 0, violated: 0, connectionBroken: 0, voidFamilies: 0, configurationViolated: 0, undecided: 0 };
  for (const o of owners) {
    if (o.status === 'not-read' || o.analysis === null) {
      v.undecided++;
      continue;
    }
    v.connectionBroken += o.analysis.connectionBroken.length;
    if (!o.analysis.established) v.undecided++;
    else if (o.analysis.void) v.voidFamilies++;
    if (!o.points.some((p) => p.configurable)) v.undecided++;
    v.undecided += o.constraints.filter((c) => !c.read && c.decided !== true).length;
    // A family-scope displaced clause makes the count an upper bound: undecided. A configuration-scope one is
    // already counted through its configuration's `not-evaluated` status below.
    v.undecided += o.displaced.filter((d) => d.scope === 'family').length;
    for (const ev of o.evaluations) {
      if (ev.verdict === 'violated') v.configurationViolated++;
      // an unread constraint is already counted undecided above; a requirement is counted here
      else if (ev.verdict === 'undecided' && ev.kind === 'requirement') v.undecided++;
    }
    for (const c of o.configurations) {
      if (c.connectionBroken !== undefined) v.connectionBroken++;
      else if (c.status === 'holds') v.holds++;
      else if (c.status === 'invalid') v.invalid++;
      else if (c.status === 'violated') v.violated++;
      else v.undecided++; // partial, not-evaluated, holds-over-read-constraints
    }
  }
  return v;
}

/** 1 (a decided negative) outranks 2 (something undecided), as in the other judging contracts. */
function exitCodeOf(owners: OwnerReport[], v: VariabilityVerdictCounts): 0 | 1 | 2 {
  if (owners.length === 0) return 2;
  if (v.invalid + v.violated + v.connectionBroken + v.voidFamilies + v.configurationViolated > 0) return 1;
  return v.undecided > 0 ? 2 : 0;
}

/* ─────────────────────────── state machines per configuration (V6) ─────────────────────────── */

/**
 * SysML v2 §7.6.1 (a configuration selects a variant for each variation) and §7.6.7 (variation and variant, kind
 * consistency) with §7.18.1 (exactly one substate active): a configuration selects one variant per active point,
 * and the machines of the configured part are those of the point (the same in every configuration) plus those the
 * selected variants own or are typed by. A machine the point types or owns outside every variant is walked once.
 * A machine a variant brings (inside it, or through its type) is walked once and reported for the configurations
 * that select the variant; a machine root that is itself a variant belongs to that variant, so a variant state's
 * own machine is reported only where the variant is selected — never as the same in every configuration. Where a
 * variant adds states or transitions outside a machine of its own or redefines a state or transition, the
 * selection is not applied to a machine: the walk stays on the superset and an info says so. Where no machine
 * holds a variation state (no element at or above it owns a transition) nothing is claimed about its reachability:
 * the point gets its no-machine line, and its variants' own states and transitions are not called additions
 * outside a machine. The walk is `reach`'s: a walk that is not exhaustive claims nothing.
 */
function nearestVariant(model: Model, e: ElementRecord): ElementRecord | undefined {
  if (isVariantUsage(e)) return e;
  let o = e.ownerId !== null ? model.get(e.ownerId) : undefined;
  while (o) {
    if (isVariantUsage(o)) return o;
    o = o.ownerId !== null ? model.get(o.ownerId) : undefined;
  }
  return undefined;
}

/** The machines an element's types (and their generals) own. */
function typeMachines(model: Model, el: ElementRecord): ElementRecord[] {
  const out = new Map<string, ElementRecord>();
  const seen = new Set<string>();
  for (const t of model.typesOf(el.id)) {
    for (const d of [t, ...generalizationsOf(model, t.id)]) {
      if (seen.has(d.id) || isLibrary(d)) continue;
      seen.add(d.id);
      for (const m of stateMachinesIn(model, d.id)) out.set(m.id, m);
    }
  }
  return [...out.values()];
}

const STATEISH = new Set(['StateUsage', 'StateDefinition', 'TransitionUsage', 'ExhibitStateUsage']);

function behaviourOf(model: Model, owner: ElementRecord, f: Formula, ownerName: string, diags: VariabilityDiagnostic[]): OwnerBehaviour {
  const result: OwnerBehaviour = { machines: [], supersetOnly: [], noMachine: [] };
  const vkey = new Map<string, { key: string; name: string }>();
  for (const p of f.points) for (const v of p.variants) vkey.set(v.key.split('/')[1], { key: v.key, name: `${p.name}::${v.name}` });
  const fixed = new Map<string, ElementRecord>();
  for (const m of typeMachines(model, owner)) fixed.set(m.id, m);
  for (const m of stateMachinesIn(model, owner.id)) if (nearestVariant(model, m) === undefined) fixed.set(m.id, m);
  for (const p of f.points) {
    const el = model.get(p.id);
    if (el) for (const m of typeMachines(model, el)) fixed.set(m.id, m);
  }
  const bringers = new Map<string, { rec: ElementRecord; keys: Set<string>; names: Set<string> }>();
  /* Readable shapes (V6 follow-up). (a) a machine a variant owns that redefines a machine the point has (a whole
   * machine written out): configurations selecting the variant walk it, the others walk the original. (b) a variant
   * state of a variation state inside a machine: the machine is walked once per distinct choice, the other variants
   * removed from a copy of the model. Both stand only while no other variant is unread (`hard` is empty) and, for (b),
   * the configurations are enumerated; otherwise the soft reasons become the superset-only lines they always were. */
  const hard: Array<{ variant: string; why: string }> = [];
  const soft: Array<{ variant: string; why: string }> = [];
  const machineRoots = new Set(stateMachinesIn(model).map((m) => m.id));
  const rootOf = (e: ElementRecord): ElementRecord | undefined => {
    let o: ElementRecord | undefined = e;
    while (o) {
      if (machineRoots.has(o.id)) return o;
      o = o.ownerId !== null ? model.get(o.ownerId) : undefined;
    }
    return undefined;
  };
  const statePoints = new Map<string, { root: ElementRecord; points: Map<string, { name: string; variants: Array<{ key: string; id: string; name: string }> }> }>();
  type Merge = { moves: Array<{ child: string; drops: string[]; into: string }>; claims: string[]; retarget: Array<[string, string]>; transitions: string[]; conflict: string | null };
  const replacers = new Map<string, { o: ElementRecord; reps: Array<{ key: string; name: string; m: ElementRecord; point: string; merge: Merge | null }> }>();
  /* In-machine variants (var-sm3, var-sm4). A machine of a variant that redefines the point's machine `tg` and refers to its
   * states or redefines its members is not a whole replacement but an addition: its direct members are merged into a copy of
   * `tg` (a member redefining a transition of `tg` replaces it; a member state redefining a state of `tg`, at any depth, has
   * its own members merged into that state). null = a whole machine; a string = a shape not readable. `claims` name what the
   * merge replaces or fills, so two selected variants that claim the same thing are a conflict, never a silent pick. */
  const mergeOf = (m: ElementRecord, tg: ElementRecord): Merge | null | string => {
    const inM = new Set<string>([m.id, ...model.descendants(m.id).map((d) => d.id)]);
    // The machine `tg` is read whole (sm-inherit I2): when it redefines an inherited machine, the members it inherits
    // are its members too, so a variant redefining one of them is an overlay on the effective machine.
    const eff = machineRegion(model, tg.id);
    const general = eff.refused === undefined && eff.bases.length > 0 ? eff : undefined;
    const inT = new Set<string>([tg.id, ...model.descendants(tg.id).map((d) => d.id), ...(general?.descendants.map((d) => d.id) ?? [])]);
    const holders = (t: ElementRecord): string[] => (t.id === tg.id && general !== undefined ? [t.id, ...general.bases] : [t.id]);
    const ends = (d: ElementRecord): string[] => [...(((d as unknown as { source?: string[] }).source) ?? []), ...(((d as unknown as { target?: string[] }).target) ?? [])];
    const inner = model.descendants(m.id).filter((d) => STATEISH.has(d.eClass));
    const refs = inner.some((d) => targets(model, d.id, 'Redefinition').some((t) => inT.has(t.id)) || ends(d).some((x) => inT.has(x) && !inM.has(x)));
    if (!refs) return null;
    const moves: Merge['moves'] = [];
    const claims: string[] = [];
    const gone = new Map<string, string>();
    let conflict: string | null = null;
    const nm = (e: ElementRecord): string => e.declaredName ?? 'a member';
    const into = (c: ElementRecord, t: ElementRecord): string | null => {
      for (const ch of model.children(c.id)) {
        // An entry/do/exit action (SysML v2 state subactions, StateDefinition/StateUsage entryAction, doAction, exitAction and checkActionUsageStateActionRedefinition; the entryAction/doAction/exitAction features are [0..1],
        // so a state has one of each kind). One the variant redefines REPLACES the inherited action (and the successions
        // leaving it); one it adds without redefining leaves two actions of one kind on the state, which the spec does not
        // say how to read: a conflict reading for the configurations selecting the variant, nothing claimed. The walk reads
        // the entry action as the opening of the state; do and exit change no reachability, but a clash is still reported.
        if (ch.eClass === 'ActionUsage' && ch.attrs.stateSubaction !== undefined) {
          const kind = String(ch.attrs.stateSubaction);
          const have = holders(t).flatMap((h) => model.children(h)).filter((x) => x.eClass === 'ActionUsage' && x.attrs.stateSubaction === kind);
          if (have.length > 0) {
            const rd = targets(model, ch.id, 'Redefinition').filter((x) => have.some((h) => h.id === x.id));
            if (have.length === 1 && rd.length === 1) {
              claims.push(`action:${kind}:${t.id}`);
              moves.push({ child: ch.id, drops: [...model.edgesFrom(have[0].id).map((e) => e.id), have[0].id], into: t.id });
            } else conflict ??= `it brings ${/^[aeiou]/.test(kind) ? 'an' : 'a'} ${kind} action to ${nm(t)}, which has one, without redefining it`;
            continue;
          }
          claims.push(`action:${kind}:${t.id}`);
          moves.push({ child: ch.id, drops: [], into: t.id });
          continue;
        }
        const rds = targets(model, ch.id, 'Redefinition').filter((x) => inT.has(x.id));
        if (rds.length > 1) return `it redefines more than one member of ${nm(t)} at once`;
        if (rds.length === 1) {
          const tt = rds[0];
          if (tt.ownerId === null || !holders(t).includes(tt.ownerId)) return `it redefines ${nm(tt)}, which is not a member of ${nm(t)}`;
          if (tt.eClass === 'TransitionUsage' && ch.eClass === 'TransitionUsage') {
            claims.push(`drop:${tt.id}`);
            moves.push({ child: ch.id, drops: [tt.id], into: t.id });
          } else if (tt.eClass === 'StateUsage' && ch.eClass === 'StateUsage') {
            // a state redefinition merges members, never replaces the state: two variants redefining the same state clash only on a member they both claim (R5)
            gone.set(ch.id, tt.id);
            const r = into(ch, tt);
            if (r !== null) return r;
          } else return `it redefines ${nm(tt)} (a ${tt.eClass}) in a way not read`;
          continue;
        }
        if (model.descendants(ch.id).some((d) => targets(model, d.id, 'Redefinition').some((x) => inT.has(x.id)))) return `it redefines a member nested inside ${nm(ch)}, which is not a redefinition of a member of ${nm(t)}`;
        if (ch.declaredName) claims.push(`new:${t.id}:${ch.declaredName}`);
        moves.push({ child: ch.id, drops: [], into: t.id });
      }
      return null;
    };
    const r = into(m, tg);
    if (r !== null) return r;
    // A transition that names a state the variant redefines means the state of the point's machine that it redefines.
    return { moves, claims, retarget: [...gone], transitions: inner.filter((d) => d.eClass === 'TransitionUsage' && ends(d).some((x) => gone.has(x))).map((d) => d.id), conflict };
  };
  const stateVariantOf = new Map<string, { pointId: string; root: ElementRecord }>();
  for (const p of f.points) {
    const pe = model.get(p.id);
    if (!pe || pe.eClass !== 'StateUsage' || p.viaDefinition !== null) continue;
    const root = rootOf(pe);
    if (!root) continue;
    for (const v of p.variants) stateVariantOf.set(v.key.split('/')[1], { pointId: p.id, root });
  }
  /* A variant of a variation state, keyed on the POINT it belongs to (the walk above stays keyed on what it can
   * walk): whether the point is a state usage, the spelling of a via-definition point, and the machine (if any)
   * that holds it. Keyed on the point's kind, not on the variant's own eClass: a state variant of a point that is
   * no state is not "itself a state of a variation state" (that shape is `variation-variant-kind`'s), and a point
   * no machine holds has nothing to be a superset of. */
  const variantPointOf = new Map<string, { pointId: string; name: string; viaDefinition: string | null; root?: ElementRecord }>();
  for (const p of f.points) {
    const pe = model.get(p.id);
    if (!pe || pe.eClass !== 'StateUsage') continue;
    const root = rootOf(pe);
    for (const v of p.variants) variantPointOf.set(v.key.split('/')[1], { pointId: p.id, name: p.name, viaDefinition: p.viaDefinition, ...(root ? { root } : {}) });
  }
  const noMachine = new Set<string>();
  const supersetWhy = (v: ElementRecord, name: string): void => {
    const why: string[] = [];
    const mine = (e: ElementRecord): boolean => nearestVariant(model, e)?.id === v.id;
    const sv = v.eClass === 'StateUsage' ? stateVariantOf.get(v.id) : undefined;
    const vp = variantPointOf.get(v.id);
    const inside = new Set<string>([v.id, ...model.descendants(v.id).map((d) => d.id)]);
    if (vp !== undefined) {
      // A variation state no machine holds is nothing to be a superset of: the point gets its no-machine line
      // and its variants are not said to add states outside a machine (there is no machine to add to). A
      // via-definition point is stated with its own reason instead of the shape-only "itself a state" phrase.
      if (vp.root === undefined) noMachine.add(vp.name);
      else if (vp.viaDefinition !== null) why.push('its variation state is typed by a variation definition (the variation-usage-typed-by-variation form)');
    }
    const ownMachines = stateMachinesIn(model, v.id).filter(mine);
    // a whole machine of the variant that redefines exactly one machine the point has, and only that
    const replacing = new Map<string, ElementRecord>();
    const merges = new Map<string, Merge | null>();
    // a fragment of the variant that is no machine of its own (a state holding only a redefined member) is a candidate too
    const frags = model.descendants(v.id).filter((e) => e.eClass === 'StateUsage' && mine(e) && !ownMachines.some((m) => m.id === e.id) && !model.ancestors(e.id).some((a) => a.id !== v.id && inside.has(a.id) && STATEISH.has(a.eClass)));
    for (const m of [...ownMachines, ...frags]) {
      const rd = rels(model, m.id, 'Redefinition');
      const tg = targets(model, m.id, 'Redefinition');
      if (sv === undefined && rd.length === 1 && tg.length === 1 && fixed.has(tg[0].id) && generalizationsOf(model, m.id).every((g) => g.id === tg[0].id || fixed.has(g.id) || isLibrary(g))) {
        const mg = mergeOf(m, tg[0]);
        if (typeof mg === 'string') why.push(mg);
        else if (mg === null && !ownMachines.some((x) => x.id === m.id)) continue;
        else { replacing.set(m.id, tg[0]); merges.set(m.id, mg); }
      }
    }
    const inReplacing = (e: ElementRecord): boolean => [...replacing.keys()].some((id) => e.id === id || model.ancestors(e.id).some((a) => a.id === id));
    const inOwn = (e: ElementRecord): boolean => [...ownMachines, ...[...replacing.keys()].map((id) => model.get(id)!)].some((m) => m.id === e.id || model.ancestors(e.id).some((a) => a.id === m.id));
    const extra = sv || (vp !== undefined && vp.root === undefined) ? [] : model.descendants(v.id).filter((e) => !isLibrary(e) && STATEISH.has(e.eClass) && mine(e) && !inOwn(e));
    if (extra.length > 0) why.push(`it adds ${extra.length > 1 ? 'states or transitions' : 'a state or transition'} (${[...new Set(extra.map((e) => e.declaredName ?? e.eClass))].slice(0, 4).join(', ')}) outside a machine of its own`);
    // var-sm7 (I3): a direct member of the variant redefining a direct member of its variation state, of the same kind, is
    // read per configuration (the variant inherits the variation state's own members and its redefinition replaces them).
    const ownRedef = (e: ElementRecord, t: ElementRecord): boolean => sv !== undefined && e.ownerId === v.id && t.ownerId === sv.pointId && e.eClass === t.eClass && (e.eClass === 'StateUsage' || e.eClass === 'TransitionUsage');
    const redef = model.descendants(v.id).filter((e) => STATEISH.has(e.eClass) && mine(e) && !inReplacing(e) && (sv ? targets(model, e.id, 'Redefinition').some((t) => !inside.has(t.id) && !ownRedef(e, t)) : rels(model, e.id, 'Redefinition').length > 0));
    if (redef.length > 0) why.push(`it redefines ${[...new Set(redef.map((e) => e.declaredName ?? e.eClass))].slice(0, 4).join(', ')}`);
    for (const rel of ['Subsetting', 'Redefinition']) {
      for (const t of targets(model, v.id, rel)) {
        if (!isLibrary(t) && (typeMachines(model, t).length > 0 || stateMachinesIn(model, t.id).length > 0)) why.push(`it ${rel === 'Subsetting' ? 'subsets' : 'redefines'} ${t.declaredName ?? 'a usage'}, which owns a machine`);
      }
    }
    if (why.length > 0) hard.push({ variant: name, why: why.join('; ') });
    for (const [mid, o] of replacing) {
      const m = model.get(mid)!;
      const e = replacers.get(o.id) ?? { o, reps: [] };
      e.reps.push({ key: vkey.get(v.id)!.key, name, m, point: vkey.get(v.id)!.key.split('/')[0], merge: merges.get(mid) ?? null });
      replacers.set(o.id, e);
      soft.push({ variant: name, why: merges.get(mid) ? `its machine ${m.declaredName ?? ''} adds or redefines members inside the machine ${o.declaredName ?? ''} the point has` : `its machine ${m.declaredName ?? ''} redefines the machine ${o.declaredName ?? ''} the point has` });
    }
    if (sv) {
      const e = statePoints.get(sv.root.id) ?? { root: sv.root, points: new Map() };
      const pt = e.points.get(sv.pointId) ?? { name: f.points.find((x) => x.id === sv.pointId)?.name ?? sv.pointId, variants: [] };
      pt.variants.push({ key: vkey.get(v.id)!.key, id: v.id, name });
      e.points.set(sv.pointId, pt);
      statePoints.set(sv.root.id, e);
      soft.push({ variant: name, why: 'the variant is itself a state of a variation state' });
    }
  };
  for (const [vid, info] of vkey) {
    const v = model.get(vid);
    if (!v || isLibrary(v)) continue;
    supersetWhy(v, info.name);
    const ownMachines = stateMachinesIn(model, v.id).filter((x) => nearestVariant(model, x)?.id === v.id);
    for (const m of [...typeMachines(model, v), ...ownMachines]) {
      if (fixed.has(m.id)) continue;
      if ([...replacers.values()].some((r) => r.reps.some((x) => x.m.id === m.id || model.ancestors(m.id).some((a) => a.id === x.m.id)))) continue;
      // A machine of the VARIANT'S OWN body is not one its type brings. A state variant typed by the point's
      // machine definition owns states of its own; the sentence used to say its type brought that machine, which
      // named the variant itself on both surfaces (S3 review, finding 1: `its type brings the machine a` when
      // `a` IS the variant). The refusal it states is about the POINT's machine — a variant's own machine that
      // specialises one the point has leaves the point's machine unwalkable per configuration — but where the
      // machine root is a variant of its own body it is still attributed to it (§7.6.1 one variant per
      // configuration, §7.18.1 one active substate, I4): the refusal and the variant's own line coexist.
      const own = ownMachines.some((x) => x.id === m.id);
      const rd = rels(model, m.id, 'Redefinition');
      const gen = generalizationsOf(model, m.id).find((g) => fixed.has(g.id));
      if (rd.length > 0 || gen !== undefined) {
        const redefined = [...new Set(targets(model, m.id, 'Redefinition').map((x) => x.declaredName ?? x.eClass))];
        hard.push({ variant: info.name, why: own
          ? `its own machine ${m.declaredName ?? ''} ${redefined.length > 0 ? `redefines ${redefined.slice(0, 4).join(', ')}` : `specialises the machine ${gen?.declaredName ?? ''} the point has`}`
          : `its type brings the machine ${m.declaredName ?? ''} that redefines or specialises one the point has` });
        // A variant's own machine that redefines something in a way the per-configuration walk above did not
        // read stays a superset reason: walking it as a machine the variant owns would claim more than was read.
        if (!(own && rd.length === 0)) continue;
      }
      const b = bringers.get(m.id) ?? { rec: m, keys: new Set<string>(), names: new Set<string>() };
      b.keys.add(info.key);
      b.names.add(info.name);
      bringers.set(m.id, b);
    }
  }
  // One no-claim line and one info per variation state no state machine holds, in `f.points` order: there is no
  // machine to walk, so nothing is claimed reachable or unreachable.
  result.noMachine = f.points.filter((p) => noMachine.has(p.name)).map((p) => p.name);
  for (const p of f.points.filter((x) => noMachine.has(x.name))) diags.push({ code: VARIABILITY_CODES.behaviour, severity: 'info', message: `${ownerName}: the variation state ${p.name} is in no state machine (no element at or above it owns a transition): no reachability is claimed${p.viaDefinition !== null ? ' (its variants come from a variation definition)' : ''}`, elementId: owner.id });
  const total = f.valid === null ? null : f.valid.length;
  type Walked = { conclusive: boolean; why?: string; conflict?: string; unreachable: string[]; dead: string[] };
  const walkIn = (mdl: Model, m: ElementRecord): Walked => {
    const mr = reachReport(mdl, { scopeId: m.id }).machines.find((x) => x.machine.id === m.id);
    if (!mr) return { conclusive: false, why: 'the machine was not read by the walk', unreachable: [], dead: [] };
    if (mr.unsupported.length > 0) return { conclusive: false, why: 'the walk refuses a construct in it', unreachable: [], dead: [] };
    if (!mr.exhaustive) return { conclusive: false, why: mr.boundHit === 'orders' ? `not every order of its regions was followed: ${mr.ordersUnread}` : mr.boundHit !== 'none' ? `the walk hit its ${mr.boundHit} bound` : 'the walk could not decide every guard', unreachable: [], dead: [] };
    if ([...mr.states.undecided, ...mr.transitions.undecided].some((x) => x.overWait !== true)) return { conclusive: false, why: mr.betweenOpen === true ? `a state or transition is not told: ${BETWEEN_OPEN}` : `a state or transition is reached ${EVENT_BETWEEN}`, unreachable: [], dead: [] };
    if (whyWait(mr) !== undefined && mr.states.unreachable.length + mr.transitions.dead.length === 0) return { conclusive: false, why: `a transition is taken only after a wait: ${WAIT_SENTENCE}`, unreachable: [], dead: [] };
    return { conclusive: true, unreachable: mr.states.unreachable.map((s) => s.name), dead: mr.transitions.dead.map((t) => t.name || t.qualifiedName) };
  };
  const walk = (m: ElementRecord): Walked => walkIn(model, m);
  /* var-sm7 (I3, user ruling 2026-11-26): on the per-configuration copy a variation state's own (non-variant) state and
   * transition members are inherited by the chosen variant, as a variant specialises the variation. They are moved into
   * the variant; a variant member that redefines one replaces it (the transitions naming the replaced state are resolved
   * to the redefinition); a variant member with the same name as a shared one and no redefinition is a clash: a conflict
   * reading, nothing claimed. Returns a conflict text, null when merged, 'error' when the copy could not be edited. */
  const inheritInto = (cp: Model, rootId: string, pointId: string, variantId: string): string | null => {
    try {
      const shared = cp.children(pointId).filter((c) => STATEISH.has(c.eClass) && !isVariantUsage(c));
      const own = cp.children(variantId);
      const replaced = new Map<string, string>();
      for (const m of shared) {
        const rd = own.filter((c) => targets(cp, c.id, 'Redefinition').some((t) => t.id === m.id));
        if (rd.length > 1) return `${rd.length} members of the chosen variant redefine ${m.declaredName ?? 'a member'} of its variation state`;
        if (rd.length === 1) replaced.set(m.id, rd[0].id);
        else if (m.declaredName && own.some((c) => c.declaredName === m.declaredName)) return `the chosen variant has a member named ${m.declaredName} that does not redefine the member of its variation state with that name`;
      }
      // The variation state's own entry/do/exit actions (user ruling 2026-11-26: own members are shared by every variant)
      // are inherited too. The variant's action of the same kind replaces one only when it redefines it (the successions
      // leaving the replaced action go with it); an action of the kind that does not redefine is a conflict reading,
      // the same rule as an action a variant brings to a state that has one (var-sm5).
      const acts = cp.children(pointId).filter((c) => c.eClass === 'ActionUsage' && c.attrs.stateSubaction !== undefined);
      const actMoves: Array<{ a: ElementRecord; drop: ElementRecord | null }> = [];
      for (const a of acts) {
        const kind = String(a.attrs.stateSubaction);
        const rival = own.filter((c) => c.eClass === 'ActionUsage' && c.attrs.stateSubaction === kind);
        if (rival.length === 0) { actMoves.push({ a, drop: null }); continue; }
        const rd = rival.filter((c) => targets(cp, c.id, 'Redefinition').some((t) => t.id === a.id));
        if (rival.length === 1 && rd.length === 1) actMoves.push({ a, drop: rd[0] });
        else return `the chosen variant brings ${/^[aeiou]/.test(kind) ? 'an' : 'a'} ${kind} action that does not redefine the ${kind} action of its variation state`;
      }
      for (const { a, drop } of actMoves) {
        if (drop === null) {
          cp.reparent(a.id, variantId);
          for (const e of cp.edgesFrom(a.id)) if (e.ownerId === pointId) cp.reparent(e.id, variantId);
        } else {
          for (const e of cp.edgesFrom(a.id)) cp.remove(e.id);
          cp.remove(a.id);
        }
      }
      for (const m of shared) {
        const to = replaced.get(m.id);
        if (to === undefined) { cp.reparent(m.id, variantId); continue; }
        for (const t of cp.descendants(rootId)) {
          if (t.eClass !== 'TransitionUsage') continue;
          const tr = t as ElementRecord & { source?: string[]; target?: string[] };
          if ((tr.source ?? []).includes(m.id) || (tr.target ?? []).includes(m.id)) cp.update(t.id, { source: (tr.source ?? []).map((x) => (x === m.id ? to : x)), target: (tr.target ?? []).map((x) => (x === m.id ? to : x)) } as Partial<ElementRecord>);
        }
        cp.remove(m.id);
      }
      return null;
    } catch { return 'error'; }
  };
  // Finalise what is readable: only while no variant is unread, and (for a variation state) the configurations are known.
  type Reading = { label: string; count: number | null; w: Walked };
  const perConfig = new Map<string, { rec: ElementRecord; variants: string[]; readings: Reading[] }>();
  // var-sm6 R2: no fixed group count. One overlay is built and walked at a time (lazily, one per distinct selected-variant
  // set), under a work budget: distinct overlays x elements of the machine. Past it the machine keeps its superset-only
  // line (never a partial per-configuration claim: a claim per configuration needs every walk; a cut stays inconclusive).
  const OVERLAY_WORK_BUDGET = 4096;
  const overBudget = (groupCount: number, root: ElementRecord): boolean => groupCount > 16 && groupCount * (model.descendants(root.id).length + 1) > OVERLAY_WORK_BUDGET;
  if (hard.length === 0) {
    const conflict = new Set<string>();
    for (const [oid, r] of replacers) {
      // redefinitions from different variation points are overlaid per configuration, which needs the configurations
      if ((new Set(r.reps.map((x) => x.point)).size > 1 && f.valid === null) || statePoints.has(oid)) conflict.add(oid);
    }
    type Rep = { key: string; name: string; m: ElementRecord; point: string; merge: Merge | null };
    for (const [oid, r] of replacers) {
      if (conflict.has(oid)) continue;
      const groups = new Map<string, { label: string; count: number | null; sel: Rep[] }>();
      if (f.valid === null) {
        groups.set('', { label: `the configurations selecting none of ${r.reps.map((x) => x.name).join(', ')}`, count: null, sel: [] });
        for (const x of r.reps) groups.set(x.key, { label: `the configurations selecting ${x.name}`, count: null, sel: [x] });
      } else {
        for (const sel of f.valid) {
          const chosen = r.reps.filter((x) => [...sel.values()].includes(x.key));
          const k = chosen.map((x) => x.key).sort().join(',');
          const g = groups.get(k) ?? { label: chosen.length === 0 ? `the configurations selecting none of ${r.reps.map((x) => x.name).join(', ')}` : `the configurations selecting ${chosen.map((x) => x.name).join(' and ')}`, count: 0, sel: chosen };
          g.count = (g.count ?? 0) + 1;
          groups.set(k, g);
        }
      }
      const anyMerge = r.reps.some((x) => x.merge !== null);
      // two selected variants that replace the whole machine, or claim the same member, are a conflict: no machine is built
      const clash = (sel: Rep[]): string | null => {
        const cf = sel.find((x) => x.merge?.conflict);
        if (cf) return `${cf.name}: ${cf.merge!.conflict}`;
        if (sel.length < 2) return null;
        const whole = sel.filter((x) => x.merge === null);
        if (whole.length > 0) return `${sel.map((x) => x.name).join(' and ')} both redefine the machine ${r.o.declaredName ?? ''}, one of them as a whole`;
        const seen = new Map<string, string>();
        for (const x of sel) for (const c of x.merge!.claims) {
          const o = seen.get(c);
          if (o !== undefined && o !== x.name) return `${o} and ${x.name} both redefine or fill the same member of the machine ${r.o.declaredName ?? ''}`;
          seen.set(c, x.name);
        }
        return null;
      };
      // a walk on a copy: the machines of the variants removed, the selected variants' additions merged into the point's machine
      const overlay = (apply: Rep[]): Walked | null => {
        try {
          const cp = model.clone();
          for (const a of apply) {
            if (!a.merge) continue;
            for (const mv of a.merge.moves) {
              for (const d of mv.drops) if (cp.has(d)) cp.remove(d);
              cp.reparent(mv.child, mv.into);
            }
            const rt = new Map(a.merge.retarget);
            for (const id of a.merge.transitions) {
              const tr = cp.get(id) as (ElementRecord & { source?: string[]; target?: string[] }) | undefined;
              if (tr) cp.update(id, { source: (tr.source ?? []).map((x) => rt.get(x) ?? x), target: (tr.target ?? []).map((x) => rt.get(x) ?? x) } as Partial<ElementRecord>);
            }
          }
          for (const x of r.reps) if (cp.has(x.m.id) && cp.remove(x.m.id).length === 0) return null;
          const rec = cp.get(r.o.id);
          return rec ? walkIn(cp, rec) : null;
        } catch { return null; }
      };
      if (overBudget(groups.size, r.o)) continue;
      const readings: Reading[] = [];
      let built = true;
      for (const g of groups.values()) {
        const c = clash(g.sel);
        let w: Walked | null;
        if (c !== null) w = { conclusive: false, conflict: c, unreachable: [], dead: [] };
        else if (!anyMerge || (g.sel.length === 1 && g.sel[0].merge === null)) w = walk(g.sel.length === 1 ? g.sel[0].m : r.o);
        else w = overlay(g.sel);
        if (!w) { built = false; break; }
        readings.push({ label: g.label, count: g.count, w });
      }
      if (!built) continue;
      perConfig.set(oid, { rec: r.o, variants: r.reps.map((x) => x.name), readings });
    }
    if (f.valid !== null) {
      for (const [rid, e] of statePoints) {
        if (!fixed.has(rid) || replacers.has(rid) || [...replacers.values()].some((r) => r.reps.some((x) => x.m.id === rid))) continue;
        const sigs = new Map<string, { removed: string[]; chosen: string[]; chosenIds: Array<{ pid: string; vid: string }>; count: number }>();
        for (const sel of f.valid) {
          const removed: string[] = [];
          const chosen: string[] = [];
          const chosenIds: Array<{ pid: string; vid: string }> = [];
          for (const [pid, pt] of e.points) {
            const k = sel.get(pid) ?? null;
            for (const v of pt.variants) {
              if (v.key === k) { chosen.push(v.name); chosenIds.push({ pid, vid: v.id }); }
              else removed.push(v.id);
            }
            if (k === null) chosen.push(`${pt.name}=none`);
          }
          const sig = removed.sort().join(',');
          const g = sigs.get(sig) ?? { removed, chosen, chosenIds, count: 0 };
          g.count++;
          sigs.set(sig, g);
        }
        if (overBudget(sigs.size, e.root)) { for (const pt of e.points.values()) for (const v of pt.variants) soft.push({ variant: v.name, why: `${sigs.size} distinct choices of the variation state(s) in the machine is over the walk budget (${OVERLAY_WORK_BUDGET} element walks)` }); continue; }
        const readings: Reading[] = [];
        let built = true;
        for (const g of sigs.values()) {
          const copy = model.clone();
          let ok = true;
          for (const id of g.removed) if (copy.has(id) && copy.remove(id).length === 0) ok = false;
          const rec = copy.get(e.root.id);
          if (!ok || !rec) { built = false; break; }
          // var-sm7 (I3): the variation state's own members go inside the chosen variant (merged with its own members)
          let clash: string | null = null;
          for (const { pid, vid } of g.chosenIds) {
            const r = inheritInto(copy, e.root.id, pid, vid);
            if (r === 'error') ok = false;
            else if (r !== null) clash ??= r;
          }
          if (!ok) { built = false; break; }
          readings.push({ label: g.chosen.join(', '), count: g.count, w: clash !== null ? { conclusive: false, conflict: clash, unreachable: [], dead: [] } : walkIn(copy, rec) });
        }
        if (!built) { for (const pt of e.points.values()) for (const v of pt.variants) soft.push({ variant: v.name, why: 'the selection overlay could not be built for the machine' }); continue; }
        perConfig.set(rid, { rec: e.root, variants: [...e.points.values()].flatMap((pt) => pt.variants.map((v) => v.name)), readings });
      }
    }
  }
  // Whatever was not read per configuration keeps (or gains) its superset-only line, never silence.
  const readSoft = new Set<string>();
  for (const [oid] of perConfig) {
    for (const r of replacers.get(oid)?.reps ?? []) readSoft.add(r.name);
    for (const pt of statePoints.get(oid)?.points.values() ?? []) for (const v of pt.variants) readSoft.add(v.name);
  }
  for (const h of hard) result.supersetOnly.push(h);
  for (const x of soft) if (!readSoft.has(x.variant)) result.supersetOnly.push(x);
  const emit = (b: Omit<MachineBehaviour, 'supersetOnly'>): void => {
    // The expression the diagnostic always computed, stored on the ONE field both this diagnostic and the CLI
    // machine line read: the two surfaces cannot drift. The per-configuration literal below carries `false` — a
    // machine walked per configuration is never superset-only.
    const supersetOnly = b.variants.length === 0 && result.supersetOnly.length > 0;
    result.machines.push({ ...b, supersetOnly });
    const superset = supersetOnly;
    const all = b.variants.length === 0 || (b.presentIn !== null && b.presentIn === b.total);
    const where = superset ? 'analysed on the superset only (a variant below changes behaviour)' : b.variants.length === 0 ? 'the same in every configuration (no variant adds or redefines it), walked once' : `present only in the configurations selecting ${b.variants.join(' or ')}${b.presentIn !== null && b.total !== null ? ` (${b.presentIn} of ${b.total})` : ''}`;
    const found = b.unreachable.length > 0 || b.dead.length > 0;
    const detail = !b.conclusive
      ? `inconclusive (${b.why}): no state is claimed reachable or unreachable`
      : found
        ? `${b.unreachable.length > 0 ? `unreachable state(s) ${b.unreachable.join(', ')}` : ''}${b.unreachable.length > 0 && b.dead.length > 0 ? '; ' : ''}${b.dead.length > 0 ? `dead transition(s) ${b.dead.join(', ')}` : ''} — ${superset ? 'on the superset; a configuration that adds or redefines behaviour may differ' : `dead in every configuration${all ? '' : ' that has it; in the others the machine does not exist'}`}`
        : superset ? 'every state reachable and no transition dead on the superset; no per-configuration claim' : 'every state reachable and no transition dead';
    const dead = found && b.conclusive && !superset;
    diags.push({ code: dead ? VARIABILITY_CODES.behaviourDead : VARIABILITY_CODES.behaviour, severity: dead ? 'warning' : 'info', message: `${ownerName}: the state machine ${b.machine} is ${where}: ${detail}`, elementId: owner.id });
  };
  if (fixed.size > 0 && vkey.size > 0) {
    for (const m of fixed.values()) if (!perConfig.has(m.id)) emit({ machine: model.qualifiedName(m.id) || m.declaredName || m.id, variants: [], presentIn: total, total, ...walk(m) });
  }
  for (const [mid, pc] of perConfig) {
    const machine = model.qualifiedName(mid) || pc.rec.declaredName || mid;
    const found = pc.readings.some((r) => r.w.conclusive && (r.w.unreachable.length > 0 || r.w.dead.length > 0));
    const b: MachineBehaviour = {
      machine, variants: pc.variants, supersetOnly: false, presentIn: total, total,
      conclusive: pc.readings.every((r) => r.w.conclusive),
      unreachable: [...new Set(pc.readings.flatMap((r) => r.w.unreachable))],
      dead: [...new Set(pc.readings.flatMap((r) => r.w.dead))],
      readings: pc.readings.map((r) => ({ label: r.label, count: r.count, conclusive: r.w.conclusive, ...(r.w.why ? { why: r.w.why } : r.w.conflict ? { why: r.w.conflict } : {}), unreachable: r.w.unreachable, dead: r.w.dead })),
    };
    const why = pc.readings.find((r) => !r.w.conclusive)?.w.why ?? pc.readings.find((r) => r.w.conflict)?.w.conflict;
    if (why) b.why = why;
    result.machines.push(b);
    const parts = pc.readings.map((r) => {
      const n = r.count !== null && total !== null ? ` (${r.count} of ${total})` : '';
      if (r.w.conflict) return `${r.label}${n}: conflict (${r.w.conflict}), no machine is built for it and nothing is claimed reachable or unreachable`;
      if (!r.w.conclusive) return `${r.label}${n}: inconclusive (${r.w.why}), no state is claimed reachable or unreachable`;
      const f2 = [r.w.unreachable.length > 0 ? `unreachable state(s) ${r.w.unreachable.join(', ')}` : '', r.w.dead.length > 0 ? `dead transition(s) ${r.w.dead.join(', ')}` : ''].filter((x) => x !== '');
      return `${r.label}${n}: ${f2.length > 0 ? f2.join('; ') : 'every state reachable and no transition dead'}`;
    });
    diags.push({ code: found ? VARIABILITY_CODES.behaviourDead : VARIABILITY_CODES.behaviour, severity: found ? 'warning' : 'info', message: `${ownerName}: the state machine ${machine} is walked per configuration (the selection applied to it; ${pc.variants.join(', ')} change it) — ${parts.join(' | ')}`, elementId: owner.id });
  }
  for (const b of bringers.values()) {
    if (perConfig.has(b.rec.id)) continue;
    let presentIn: number | null = null;
    if (f.valid !== null) presentIn = f.valid.filter((sel) => [...sel.values()].some((k) => k !== null && b.keys.has(k))).length;
    emit({ machine: model.qualifiedName(b.rec.id) || b.rec.declaredName || b.rec.id, variants: [...b.names], presentIn, total, ...walk(b.rec) });
  }
  for (const s of result.supersetOnly) {
    diags.push({ code: VARIABILITY_CODES.behaviour, severity: 'info', message: `${ownerName}: the variant ${s.variant} changes behaviour (${s.why}): behaviour analysed on the superset only — the selection is not applied to a state machine, so no per-configuration reachability is claimed`, elementId: owner.id });
  }
  return result;
}

/* ───────────────────────────────── rendering ───────────────────────────── */

const STATUS_WORD: Record<ConfigurationStatus, string> = {
  invalid: 'INVALID',
  'not-evaluated': 'NOT EVALUATED',
  partial: 'PARTIAL',
  holds: 'HOLDS',
  'holds-over-read-constraints': 'HOLDS (over the constraints read)',
  violated: 'VIOLATED',
};

export function variabilityLines(r: VariabilityReport, name: string): string[] {
  const out: string[] = [];
  out.push(`${name}: ${r.owners.length} variability owner(s) — ${r.summary.errors} error(s), ${r.summary.warnings} warning(s), ${r.summary.infos} info`);
  if (r.owners.length === 0) out.push('  no variation point in this file: nothing to configure');
  for (const o of r.owners) {
    out.push('', `${o.name}`);
    if (o.status === 'not-read') {
      out.push('  NOT READ:', ...o.reasons.map((x) => `    ${x}`));
      continue;
    }
    for (const p of o.points) {
      out.push(
        `  point ${p.name}${p.optional ? ' [0..1]' : ''}${p.viaDefinition ? ` (variants from ${p.viaDefinition})` : ''}: ${p.variants.map((v) => v.name).join(' | ') || 'NO VARIANTS — cannot be configured, left out'}` +
          (p.activatedBy ? `  active only when ${vname(o.points, p.activatedBy)}` : '') +
          (p.sharedAcrossInstances ? '  (one shared choice for every instance)' : ''),
      );
    }
    for (const c of o.constraints) out.push(`  constraint ${c.name}: ${c.read ? 'read' : c.decided === true ? 'evaluated with the values of each configuration' : `NOT READ as a choice between variants — ${c.reason}`}`);
    for (const d of o.displaced) out.push(`  constraint ${d.name}: NOT READ — ${d.reason}`);
    const a = o.analysis!;
    if (!a.established) out.push(`  family: not established — ${a.reason}`);
    else {
      out.push(`  family: ${a.void ? 'VOID (no valid configuration)' : `${a.exact ? '' : 'at most '}${a.valid} valid of ${a.structural} structural`}`);
      if (a.excludedPoints.length > 0) out.push(`    ranging over the points that can be configured; left out: ${a.excludedPoints.join(', ')}`);
      out.push(`    core variants: ${a.core.join(', ') || 'none'}`, `    dead variants: ${a.dead.join(', ') || 'none'}`, `    false-optional: ${a.falseOptional.join(', ') || 'none'}`);
      if (a.connectionBroken.length > 0) {
        out.push(`    CONNECTION BROKEN in ${a.connectionBroken.length} valid configuration(s) (counted in \`valid\`: that figure answers the constraint question only):`);
        for (const b of a.connectionBroken.slice(0, 20)) out.push(`      ${b.configuration}: ${b.kind === 'flow' ? 'FLOW BROKEN ' : ''}${b.connector} — ${b.why}`);
      }
      if (a.redundant.length > 0) out.push(`    redundant constraints: ${a.redundant.join(', ')} (removing one leaves the valid configurations unchanged)`);
      if (!a.exact) out.push(o.displaced.some((d) => d.scope === 'family') || o.constraints.some((c) => !c.read && c.decided !== true)
        ? '    (constraints not read: the count is an upper bound; dead, core and void remain sound)'
        : '    (what is violated below takes no configuration out of the count: it is an upper bound; dead, core and void remain sound)');
      for (const c of a.configurations) out.push(`    - ${c.join(', ')}`);
    }
    if (a.void && a.voidCore !== null) out.push(`    void explained: ${a.voidCore.length === 0 ? 'the variation structure alone admits no configuration' : `conflicting constraints (minimal): ${a.voidCore.join(', ')}`}`);
    for (const d of a.deadWhy) if (!a.void) out.push(`    dead ${d.variant}: killed by ${d.killedBy.join(', ') || 'the variation structure'}`);
    for (const ev of o.evaluations) {
      out.push(`  ${ev.kind} ${ev.name}: every configuration ${ev.verdict === 'holds' ? 'HOLDS' : ev.verdict === 'violated' ? 'is NOT satisfied (VIOLATED in ' + ev.violated + ')' : 'is undecided'} — ${ev.coverage}; ${ev.holds} holds, ${ev.violated} violated, ${ev.undecided} undecided${ev.qualified ? ' (constraints not read could exclude a violating configuration)' : ''}`);
      for (const it of ev.items.slice(0, 20)) out.push(`    ${it.word}  ${it.configuration}${it.values.length > 0 ? ` — ${it.values.join(', ')}` : ''}${it.reason ? ` — ${it.reason}` : ''}`);
    }
    for (const m of o.behaviour.machines) out.push(`  machine ${m.machine}: ${m.supersetOnly ? 'analysed on the superset only' : m.variants.length === 0 ? 'same in every configuration' : `only with ${m.variants.join(' or ')}${m.presentIn !== null && m.total !== null ? ` (${m.presentIn} of ${m.total})` : ''}`} — ${m.conclusive ? (m.unreachable.length + m.dead.length === 0 ? 'every state reachable, no dead transition' : `unreachable: ${m.unreachable.join(', ') || 'none'}; dead: ${m.dead.join(', ') || 'none'}`) : `inconclusive (${m.why})`}`);
    for (const point of o.behaviour.noMachine) out.push(`  no state machine holds the variation state ${point} — no reachability is claimed`);
    for (const s of o.behaviour.supersetOnly) out.push(`  behaviour analysed on the superset only: variant ${s.variant} — ${s.why}`);
    for (const c of o.configurations) {
      out.push(`  configuration ${c.name}: ${STATUS_WORD[c.status]}`);
      // The status above answers the selection constraints only. When this named configuration's
      // selection is one the per-configuration evaluation found VIOLATED, say so beside it: a bare
      // HOLDS next to a violated constraint would read as the configuration satisfying it. That is
      // with the family's values: with its own, where it has another, the configuration may satisfy it.
      const at = (kind: string, of: string, values: readonly string[]): string => `${kind} ${of}${values.length > 0 ? ` — ${values.join(', ')}` : ''}`;
      for (const x of c.evaluated ?? []) {
        if (x.word === 'VIOLATED') out.push(`    VIOLATES ${at(x.kind, x.name, x.values)} (its selection is valid; the configuration does not satisfy it)`);
        if (x.word === 'UNDECIDED') out.push(`    undecided here: ${at(x.kind, x.name, [])}${x.reason === undefined ? '' : ` — ${x.reason}`}`);
      }
      const picked = c.selections.map((s) => s.text.replace(/^:>>\s*/, '')).sort().join(', ');
      for (const ev of o.evaluations) {
        for (const it of ev.items) {
          if (it.word !== 'VIOLATED' || ev.configurationId !== undefined) continue;
          const own = c.evaluated?.find((x) => x.id === ev.id && x.name === ev.name);
          if (picked === '' || it.configuration.split(', ').sort().join(', ') !== picked || own?.word === 'HOLDS' || own?.word === 'VIOLATED') continue;
          out.push(`    the family's values violate ${at(ev.kind, ev.name, it.values)} (its selection is valid; whether its own values do too is not decided)`);
        }
      }
      for (const s of c.selections) out.push(`    ${s.status}  ${s.text} — ${s.reason}`);
      if (c.missing.length > 0 && c.status === 'partial') out.push(`    missing: ${c.missing.join(', ')}`);
      if (c.completes !== undefined) out.push(`    completes: ${c.completes ? `yes, e.g. ${c.completion!.join(', ')}` : `NO (${c.blockedBy!.join(', ')})`}`);
      if (c.forced) out.push(`    forced: ${c.forced.join(', ') || 'nothing'}`);
      if (c.violated) out.push(`    violated: ${c.violated.join(', ')}`);
      for (const b of c.connectionBroken ?? []) out.push(`    ${b.kind === 'flow' ? 'FLOW' : 'CONNECTION'} BROKEN: ${b.connector} — ${b.why}`);
      if (c.note) out.push(`    ${c.note}`);
    }
  }
  if (r.diagnostics.length > 0) out.push('', ...r.diagnostics.map((d) => `  ${d.severity.padEnd(7)} ${d.code}  ${d.message}`));
  return out;
}
