/**
 * `consistency` — can all the requirements on one subject hold at once, and if
 * not, which of them collide?
 *
 * THE CHARTER OF THIS FILE, IN ONE LINE: **inconsistency is only ever reported
 * with a NAMED subset that came out of an unsat core, and "consistent" is only
 * ever reported beside the count of what was left out.** Everything below is
 * one of those two sentences made mechanical:
 *
 *  - **The values in the file do not get to answer the question.** A
 *    requirement set is inconsistent when nothing at all can satisfy it, so
 *    every feature that carries a LITERAL value is released and only the
 *    STRUCTURAL axioms — `assert constraint` bodies, `bind` equalities and the
 *    defining equations of derived features — are kept. Otherwise `mtow <= 25`
 *    and `mtow >= 30` would be answered by whatever `mtow` happens to be today,
 *    which is a question about one design point and not about the requirement
 *    set. `--with-values` re-pins them and SAYS SO on every line, because it is
 *    a different and weaker question: "do the requirements hold together *at
 *    the point this file states*".
 *  - **UNSAT is sound under a partial context; SAT is not.** A relation a gate
 *    refused is not asserted, and adding an assertion can only make a set
 *    *less* satisfiable — so an inconsistency found without it is still an
 *    inconsistency, while a satisfying point found without it may be excluded
 *    by the very relation that was dropped. So "consistent" is only ever
 *    reported over a set that REACHES no refused relation — none of its own
 *    clauses, and no refused axiom sharing a feature or a symbol with what it
 *    asserts — and beside the count of the refusals it does not reach; a set
 *    that reaches one is undecided. It is the mirror image of the rule in
 *    {@link ./engines/smt}, where a PROOF survives a partial context and a
 *    refutation does not.
 *  - **Two instances are two unknowns.** A feature with no value read through
 *    an instance has that instance's own symbol (`ContractVariable.instance`),
 *    so `s.a.v` and `s.b.v` are two unknowns, as KerML makes them, and an
 *    inconsistency over them is one the model states — never an equality one
 *    symbol for every instance would have added.
 *  - **A core is a "conflicting subset" and nothing stronger.** z3's unsat core
 *    is not minimal, and calling it minimal would tell a reader that removing
 *    any one member fixes the model. Only `--minimize`, having run its deletion
 *    loop to completion, earns the word — {@link ConsistencyGroup.minimized} is
 *    the flag and {@link ConsistencyGroup.coreLabel} is the phrase, and nothing
 *    here composes that phrase twice.
 *  - **An empty question is never a green answer.** A group whose requirements
 *    state no relation this lane encodes is `inconclusive`, never "consistent":
 *    an empty conjunction is satisfiable and says nothing about a requirement
 *    set. Same rule, same reason, as `verify` refusing to exit 0 over a model
 *    that states no obligation.
 *  - **The word `realizable` appears nowhere.** This decides SATISFIABILITY of
 *    static contracts. Reactive realizability is a different question with a
 *    different answer (§6 non-goal 5), and the word is reserved by the claims
 *    guard.
 *
 * WHAT IS ASSERTED PER REQUIREMENT: `A ⇒ G`, one implication per guarantee,
 * because that is what a requirement MEANS. The shipped library says so in its
 * own words — `Requirements::RequirementCheck` is
 * `allTrue(assumptions()) implies allTrue(constraints())` — and `verify` reads
 * the same file the same way, so the two judging commands cannot disagree about
 * what a requirement is. Asserting `A ∧ G` instead would force one design point
 * to satisfy every antecedent at once, and mode- and phase-conditional
 * requirements — `assume { mode == cruise }` against `assume { mode == ferry }`
 * — would come back as a contradiction. They are not one: their antecedents are
 * mutually exclusive, so no single point is ever required to meet both
 * guarantees. That false alarm fires on the most ordinary pattern in systems
 * engineering, which is why the conjunction reading is not available here and
 * why {@link READING} is printed on every verdict line: "consistent" under an
 * implication reading and under a conjunction reading are different claims.
 *
 * WHAT THE IMPLICATION READING COSTS, and how that is paid rather than hidden.
 * `⋀ (Aᵢ ⇒ Gᵢ)` is satisfiable by making every antecedent false, so on its own
 * it would call a requirement set consistent precisely when nobody can exercise
 * it — the vacuity trap, arriving one level up. So a requirement that carries
 * assumptions is asked a SECOND question ({@link ConsistencyGroup.unengageable}):
 * can this requirement be ENGAGED at a point that satisfies the whole set —
 * `⋀ (Aⱼ ⇒ Gⱼ) ∧ Aᵢ`? A requirement whose answer is no applies at no point the
 * set admits, and a set that holds only because one of its requirements never
 * applies is NOT reported consistent: the group is `inconclusive` under
 * `verification/vacuous` — the same code `verify` files for an obligation
 * discharged by an antecedent nothing satisfies, and §2's rule for this lane
 * that vacuity is inconclusive always and no flag launders it. The witness is
 * still published, because the set IS satisfiable; what is undecided is whether
 * the requirements mean anything at that point. Where the set is asked of several
 * parts, a requirement applies nowhere if it applies to none of them.
 *
 * Mutually exclusive modes PASS this check — each is engaged at its own point,
 * which is the whole discrimination the implication reading buys — while two
 * requirements under the SAME assumption whose guarantees collide fail it, so
 * the conflicts the conjunction reading was kept for are still found.
 *
 * The backend is passed IN, exactly as {@link ./engines/smt} takes it: whether a
 * solver exists is decided once, in `src/api/verification.ts`, and an absent
 * solver is `verification/tool-absent` rather than a fallback to anything.
 */

import { isDefinition, isUsage, type ElementId, type ElementRecord, type Model } from '@core/index';
import { conforms } from './conformance';
import {
  contractsOf,
  type Contract,
  type ContractVariable,
  type Fragment,
  type Refusal,
  type RefusalReason,
} from './contracts';
import { askedOfAny, askedOfEach, askedOfSpare, askedRows, askedSets, requiredIn, type AskedTogether } from './asked-of';
import { isOutsideTheFragment } from './engines/literal';
import { readOf } from './path-values';
import { releasedRows } from './released-values';
import { subjectOf } from './asked-names';
import { placeNamed } from './asked-thing';
import { sharedDefinitions } from './defining-equation';
import { effectiveQualifiedName, generalizationsOf, redefinedClosure, subjectTypeOf } from './inheritance';
import { standsOutright } from './requirement-clauses';
import { limitsStated } from './stated-limits';
import { isListedNumber, listedNumberRows } from './listed-numbers';
import { namesOf } from './connected-ends';
import { askedBack, counts, type Back } from './asked-back';
import { changedByFlows, flowSentence, flowsAsEqualities, type FlowsAsked } from './value-flows';
import { aboutOneNamed, requirementReadings, requirementReadIn } from './requirement-readings';
import { checkConstraints, checksByRow, type ConstraintCheck } from './evaluate-model';
import { rereadRelation, tieSentence, type PointValues } from './exact';
import {
  checksOfRows,
  clauseRowIdOf,
  isFreedValueAxiom,
  isOfOneThing,
  obligationsOf,
  reachOfRow,
  reachedBy,
  refusalReaches,
  unreadRowRefusal,
  type Obligation,
  type RefusalReach,
} from './obligations';
import {
  encodeRelation,
  encodeScript,
  encodeVariables,
  type EncodeVariable,
  type EncodedRelation,
  type ScriptAssertion,
} from './smt/encode';
import { rereadPoint, type CheckOutcome, type WitnessValue, type Z3Backend } from './smt/z3-bridge';
import {
  attachClasses,
  classesOf,
  keepClasses,
  classifyRow,
  ClassRollup,
  pinnedSymbolsOf,
  refusedClassOf,
  scriptClassOf,
  type Layer,
  type RowClass,
  type ScriptClass,
} from './smt/classes';
import { atDefaultSentence, DefaultsRestedOn, statingOf, type AtDefault } from './at-default';
import { preparedFor, whyNotKnown, type Asked } from './there-is';
import { aboutOf } from './unread-reach';

/**
 * The largest core `--minimize` will attempt to reduce, by default.
 *
 * Minimisation costs one check per core member (§6), and a core is not bounded
 * by anything but the model. The bound is a BUDGET rather than a truncation:
 * the core itself is always reported in full — a core printed short is a core
 * that names the wrong set — and what the bound stops is the deletion loop. A
 * core bigger than this comes back with `minimized: false` and the sentence
 * says the budget was the reason, so a reader is never left to wonder whether
 * "conflicting subset" means "we did not try" or "we tried and it is not
 * minimal".
 */
export const DEFAULT_MAX_CORE = 8;

/**
 * The reading every verdict line carries, composed HERE and nowhere else.
 *
 * "Consistent" under the implication reading and under a conjunction reading
 * are different claims about a model, so the claim says which one it is rather
 * than leaving a reader to assume the other. See the module header.
 */
export const READING = 'each requirement read as `assume ⇒ require`';

/** How a consistency run is narrowed, bounded and told what to pin. */
export interface ConsistencyOptions {
  /** The solver. Absence is decided by the caller, never here. */
  backend: Z3Backend;
  /**
   * Only the subject types that conform to this element.
   *
   * A REF naming a supertype answers for its subtypes, because that is what
   * `conforms` means and what a reader typing a definition name expects.
   */
  subjectId?: ElementId;
  /** Re-pin the literal feature values as axioms. A different, weaker question. */
  withValues?: boolean;
  /** Run the deletion loop over the core, and earn the word "minimal". */
  minimize?: boolean;
  /** The deletion loop's budget — see {@link DEFAULT_MAX_CORE}. */
  maxCore?: number;
  /** The per-check budget in ms. Every check in this lane is bounded. */
  timeoutMs?: number;
}

/** The subject a group of requirements is about. */
export interface ConsistencySubject {
  /** The name a contract writes after `subject`, for the reader. */
  name: string;
  /** The type as written (`AirVehicle`), or `null`. */
  typeRef: string | null;
  /** The type's element id — the group key, since two packages may share a name. */
  typeId: ElementId | null;
  /** The type's qualified name, when it resolves to an element. */
  typeQualifiedName: string | null;
}

/** One relation nothing asserted, with the gate that refused it. */
export interface RefusedRelation {
  id: ElementId;
  qualifiedName: string;
  expression: string;
  /** The words of the file, where `expression` is the formula a call in them is read as. */
  written?: string;
  reason: RefusalReason;
  detail: string;
  /** The requirement it belongs to, or `null` for a model-level axiom. */
  requirement: string | null;
}

/** One requirement as this command counted it. */
export interface ConsistencyRequirement {
  id: ElementId;
  qualifiedName: string;
  /** The `<R-UAV-001>` short name, or `''` — the reader's name for it. */
  shortId: string;
  declaredName?: string;
  /** How many of its relations were asserted, and how many a gate refused. */
  asserted: number;
  refused: number;
}

/**
 * What one core member IS.
 *
 * `guarantee` rather than `requirement`, because that is the precision the
 * implication reading buys: what enters the script under a tracking literal is
 * a requirement's GUARANTEE, asserted under that requirement's assumptions. An
 * `assume` clause is never asserted on its own and can therefore never be a
 * conflicting subset's member by itself — it travels with the guarantee it
 * conditions, in {@link CoreMember.assumptions}, so a reader can see the whole
 * implication that collided rather than half of it. `type` is a FEATURE'S TYPE FLOOR: `Natural` is declared
 * `Int` and this lane asserts `n >= 0` beside the request's own relations, so a core over a model that
 * contradicts it has to name the floor or it would read as a subset nobody can find.
 */
export type CoreMemberKind = 'guarantee' | 'axiom' | 'type';

/** One member of a conflicting subset, named the two ways the plan requires. */
export interface CoreMember {
  /** The `:named` label z3 handed back — kept so a reader can find it in the script. */
  label: string;
  /** The element the relation IS: a clause, a feature value or a binding edge. */
  id: ElementId;
  qualifiedName: string;
  expression: string;
  /** The words of the file, where `expression` is the formula a call in them is read as. */
  written?: string;
  /** A `require` clause under its assumptions, or a fact the model states. */
  kind: CoreMemberKind;
  /**
   * The `assume` clauses the guarantee was asserted under, as written.
   *
   * Empty for an unconditional requirement and for an axiom. A conditional
   * requirement in a core conflicts ONLY where its antecedent holds, and a
   * subset printed without that is a subset a reader would try to fix in the
   * wrong clause.
   */
  assumptions: string[];
  /** The requirement the clause belongs to, when it is one. */
  requirement: { id: ElementId; qualifiedName: string; shortId: string } | null;
}

/**
 * A requirement this set admits no point for — satisfiable, and never engaged.
 *
 * See the module header: it is what the implication reading costs, paid by an
 * extra check per conditional requirement rather than left for a reader to
 * discover.
 */
export interface UnengageableRequirement {
  id: ElementId;
  qualifiedName: string;
  shortId: string;
  /** The `assume` clauses that cannot hold here, as written. */
  assumptions: string[];
}

/** What this command concluded about one requirement set. */
export type ConsistencyOutcome = 'consistent' | 'inconsistent' | 'inconclusive';

/** One subject's requirement set, and what came of it. */
export interface ConsistencyGroup {
  subject: ConsistencySubject | null;
  requirements: ConsistencyRequirement[];
  outcome: ConsistencyOutcome;
  /** The `verification/*` code, for a group that is not `consistent`. */
  code: string | null;
  /** The sentence a person reads. It always carries the refused count and the mode. */
  detail: string;
  /** The conflicting subset, for `inconsistent` and empty otherwise. */
  core: CoreMember[];
  /** Did `--minimize` run its deletion loop to completion over this core? */
  minimized: boolean;
  /**
   * The phrase the core may be printed under.
   *
   * Composed HERE and nowhere else, so "minimal" cannot be reached by a
   * renderer that forgot to read {@link minimized}.
   */
  coreLabel: string;
  /**
   * Requirements of this set that apply at no point the set admits.
   *
   * Only ever non-empty beside `consistent`: it is the second question the
   * implication reading obliges, and it is asked only when there is a set to
   * ask it of.
   */
  unengageable: UnengageableRequirement[];
  /** The design point the solver found, for `consistent` and empty otherwise. */
  witness: WitnessValue[];
  /** Was every asserted requirement relation re-read as true at that point? */
  witnessConfirmed: boolean;
  /** Relations of this group's requirements that nothing asserted. */
  refused: RefusedRelation[];
  /**
   * Requirements that carry prose and no relation at all.
   *
   * Counted apart from {@link refused}, because no gate refused them: the file
   * simply does not say, formally, what they require. Folding the two together
   * would report a model with prose requirements as one whose relations this
   * tool turned down.
   */
  noFormalClause: number;
  /** The plan's two-word fragment vocabulary, free-relative. */
  fragment: Fragment;
  /** The `set-logic` the script actually declared. `''` when none ran. */
  logic: string;
  /** How many solver checks this group cost, including its share of the axiom check. */
  checks: number;
}

/** What one run came to. */
export interface ConsistencyResult {
  groups: ConsistencyGroup[];
  /** Was the question asked at the model's own values? */
  withValues: boolean;
  /** Was the deletion loop asked for? */
  minimize: boolean;
  /** The deletion loop's budget, in core members. */
  maxCore: number;
  /**
   * The feature values released because they are literals — by qualified name,
   * sorted. Empty under `--with-values`, and that is the whole difference
   * between the two modes stated as data rather than as prose.
   */
  released: string[];
  /**
   * Every relation nothing asserted, over the whole run — each listed ONCE.
   *
   * Deduplicated by element id, because a contract on a supertype is a member
   * of every subtype's group: a run-level list built by concatenating the
   * groups would report one refused relation as two the moment a model has a
   * type hierarchy, and this is the figure the plan's MUST-NEVER rule makes
   * travel beside the word "consistent".
   */
  refused: RefusedRelation[];
  /** Every requirement no point of its own set engages, over the whole run. */
  unengageable: UnengageableRequirement[];
  /** How many requirements were considered at all. */
  requirements: number;
  /**
   * How many DISTINCT requirements carry prose and no relation at all.
   *
   * Counted here rather than summed over the groups, because a contract on a
   * supertype belongs to every subtype's group: summing would report one prose
   * requirement as two the moment a model has a type hierarchy, and the figure
   * travels beside the refused count on every verdict a reader acts on.
   */
  noFormalClause: number;
  /** `check(A)` over the structural axioms, once per run. */
  axiomsConsistent: boolean;
  /** The unsat core of the axiom check, when there was one. */
  axiomCore: CoreMember[];
  /** Total solver checks. */
  checks: number;
  /** The per-check budget every check above ran under. */
  timeoutMs: number | undefined;
}

/* ─────────────────────────── the encoded worklist ────────────────────────── */

/** One worklist row, encoded under its own scale and the run's free set. */
interface EncodedRow {
  row: Obligation;
  /** `undefined` when the row could not be encoded — the reason is beside it. */
  encoded?: EncodedRelation;
  /** The variables as THIS relation reads them. */
  vars: EncodeVariable[];
  refusal?: Refusal;
}

/**
 * Encode one row's body under its OWN scale decision and the caller's free set.
 *
 * The same three lines `judgeBySmt` runs, for the same reason: a relation the
 * gates left in raw magnitudes (`range = 5.0 [km]` against a bare `<= 10.0`) is
 * read in kilometres by every surface of this tool, and an encoder that scaled
 * it because it COULD would report `5000 <= 10`. `row.scaled` is the gates' own
 * answer and it is what is passed; nothing here re-derives it.
 */
function encodeRow(row: Obligation, free: ReadonlySet<string>): EncodedRow {
  const spellings = new Set<string>(free);
  for (const v of row.vars) if (free.has(v.qualifiedName)) spellings.add(v.path);
  const vars = encodeVariables(row.vars, row.sortPerVar, { scaled: row.scaled, free: spellings });
  // A row over a name this tool reads no value for here is not asserted
  // (see `unreadRowRefusal`).
  const unread = unreadRowRefusal(row);
  if (unread) return { row, vars, refusal: unread };
  if (row.node === null || row.encodable !== true) {
    return {
      row,
      vars,
      refusal:
        row.encodable === true
          ? { reason: 'unparseable', detail: 'the relation has no readable body' }
          : row.encodable,
    };
  }
  const encoded = encodeRelation(row.node, vars);
  return encoded.ok ? { row, vars, encoded } : { row, vars, refusal: encoded.refusal };
}

/**
 * One assertion and everything that must travel with it.
 *
 * A UNIT, not an assertion, because the deletion loop removes relations and a
 * relation may carry `≠ 0` side conditions the encoder added for it. Dropping
 * the relation and keeping its guard would leave a script asserting something
 * about a divisor that is no longer divided by, and dropping the guard alone
 * would change the meaning of a relation nobody asked to remove.
 */
interface Unit {
  row: EncodedRow;
  /** A UNIT is a relation: the floor is no relation of the model's and never gets one. */
  kind: 'guarantee' | 'axiom';
  /** The requirement the row belongs to, for a clause under a tracking literal. */
  contract: Contract | null;
  /**
   * The encoded `assume` clauses this guarantee is asserted under.
   *
   * Empty for an axiom and for an unconditional requirement. They are part of
   * the UNIT rather than units of their own because the implication is what is
   * asserted: an antecedent removed from the script while its consequent stays
   * would turn a conditional requirement into an unconditional one, which is
   * the strictly stronger claim and not the one the file makes.
   */
  premises: EncodedRow[];
  assertions: ScriptAssertion[];
}

/** The label a row's assertion carries — a qualified name, never an element id. */
function nameOf(row: Obligation): string {
  return row.element.qualifiedName || row.expression;
}

/**
 * One relation as a unit: the tracking literal, plus the guards it obliged.
 *
 * The `kind` on the assertion is what the LABEL says, and the label is what
 * comes back in an unsat core — so a reader who sees `goal:P::R::«…»` in a core
 * knows it was a requirement clause and `axiom:P::part::mass` knows it was a
 * fact the model states.
 *
 * A GUARANTEE IS ASSERTED AS AN IMPLICATION, under its requirement's `assume`
 * clauses (module header). One assertion, not several, so the tracking literal
 * tracks the whole implication and an unsat core names the requirement that
 * carried it rather than an antecedent nobody asserted. The side conditions
 * the encoder added — a `≠ 0` under a division — go on the side of the
 * implication their relation stands on: an antecedent's guard conditions the
 * implication (a requirement whose assumption cannot even be read does not
 * apply), and a consequent's guard is part of what the requirement demands.
 */
function unitOf(
  row: EncodedRow,
  kind: Unit['kind'],
  contract: Contract | null,
  premises: readonly EncodedRow[] = [],
): Unit {
  const encoded = row.encoded;
  const kept = premises.filter((p) => p.encoded !== undefined);
  if (!encoded) return { row, kind, contract, premises: [...kept], assertions: [] };
  const label = nameOf(row.row);
  if (kind === 'axiom') {
    // A fact the model states, with its guards beside it: there is no
    // antecedent to hang them under, and the model asserts both outright.
    return {
      row,
      kind,
      contract,
      premises: [],
      assertions: [
        { kind: 'axiom', name: label, term: encoded.term },
        ...encoded.sideConditions.map((s) => ({ kind: 'side' as const, name: label, term: s.term })),
      ],
    };
  }
  const consequent = conjunction([encoded.term, ...encoded.sideConditions.map((s) => s.term)])!;
  const antecedent = conjunction(
    kept.flatMap((p) => [p.encoded!.term, ...p.encoded!.sideConditions.map((s) => s.term)]),
  );
  return {
    row,
    kind,
    contract,
    premises: [...kept],
    assertions: [
      {
        kind: 'goal',
        name: label,
        term: antecedent === null ? consequent : `(=> ${antecedent} ${consequent})`,
      },
    ],
  };
}

/** `(and …)` over the terms that are actually there, or `null` for none. */
function conjunction(terms: readonly string[]): string | null {
  if (terms.length === 0) return null;
  if (terms.length === 1) return terms[0];
  return `(and ${terms.join(' ')})`;
}

/** The rows one unit's assertion is built from: its own, and its antecedent's. */
function rowsOf(unit: Unit): EncodedRow[] {
  return [unit.row, ...unit.premises];
}

/** Every symbol one unit's assertion reads, its antecedent's included. */
function readsOf(unit: Unit): string[] {
  return rowsOf(unit).flatMap((r) => r.encoded?.reads ?? []);
}

/** Every variable these units may read, deduplicated by qualified name. */
function variablesOf(units: readonly Unit[]): EncodeVariable[] {
  const out: EncodeVariable[] = [];
  const seen = new Set<string>();
  for (const u of units) {
    // The antecedent's variables are declared too, or a script would assert an
    // implication over a symbol it never declared.
    for (const v of rowsOf(u).flatMap((r) => r.vars)) {
      if (seen.has(v.qualifiedName)) continue;
      seen.add(v.qualifiedName);
      out.push(v);
    }
  }
  return out;
}

/** A `type:` core member's declaration: the feature whose type floor the assertion carries. */
interface TypeMember {
  /** The element the declaration IS — the feature the model types. */
  id: ElementId;
  qualifiedName: string;
  expression: string;
}

/** One script over a set of units, with the labels it gave each assertion. */
function scriptOf(units: readonly Unit[]): {
  text: string;
  logic: string;
  fragment: Fragment;
  /** label → the unit that produced the assertion carrying it. */
  owners: Map<string, Unit>;
  /** label → the type floor the last assertions carry. A floor is not a relation, so no Unit owns one. */
  types: Map<string, TypeMember>;
  symbols: string[];
  /** The script's own constraint class, from its bytes, read when it is recorded (a label: nothing here reads it). */
  scriptClass: () => ScriptClass;
} {
  const assertions: ScriptAssertion[] = [];
  const from: Unit[] = [];
  for (const u of units) {
    for (const a of u.assertions) {
      assertions.push(a);
      from.push(u);
    }
  }
  const variables = variablesOf(units);
  const script = encodeScript({
    variables,
    assertions,
    nonlinear: units.some((u) => rowsOf(u).some((r) => r.encoded?.nonlinear === true)),
    syntacticNonlinear: units.some((u) =>
      rowsOf(u).some((r) => r.encoded?.syntacticNonlinear === true),
    ),
  });
  // `encodeScript` returns its labels in ASSERTION order and makes them unique
  // itself, so the mapping back from a core is an index lookup rather than a
  // second implementation of its uniquifying rule. A second implementation is
  // exactly how a core would end up attributed to the wrong requirement.
  const owners = new Map<string, Unit>();
  script.labels.forEach((label, i) => {
    const owner = from[i];
    if (owner) owners.set(label, owner);
  });
  // A FLOOR'S DECLARATION is the `ContractVariable` the units read under the name the label carries — the
  // element id the core member needs, which the encoder's variable no longer holds.
  const declarations = new Map<string, ContractVariable>();
  for (const u of units) {
    for (const encoded of rowsOf(u)) {
      for (const v of encoded.row.vars) {
        const key = v.symbol ?? v.qualifiedName;
        if (!declarations.has(key)) declarations.set(key, v);
      }
    }
  }
  const types = new Map<string, TypeMember>();
  for (const t of script.typeAxioms) {
    const v = declarations.get(t.qualifiedName);
    if (v === undefined) continue;
    const name = short(t.qualifiedName);
    types.set(t.label, {
      id: v.featureId,
      qualifiedName: v.qualifiedName,
      expression: `${name} is typed ${t.type}: ${name} >= ${t.floor}`,
    });
  }
  return {
    text: script.text,
    logic: script.logic,
    fragment: script.fragment,
    owners,
    types,
    symbols: script.symbols,
    scriptClass: () =>
      scriptClassOf(script.shape, script.logic, new Map(variables.map((v) => [v.qualifiedName, v.sort] as const))),
  };
}

/* ───────────────────── the constraint class of what was sent ───────────────────── */

/** A row beside its encoding, as the register reads it. Memoised on the worklist row. */
const classOfRow = (model: Model, e: EncodedRow): RowClass =>
  classifyRow(e.row, { model, ...(e.encoded !== undefined ? { encoded: e.encoded } : {}) });

/** Which side of the encoder a refusal was made on: the gates (and this lane's own policy), or the encoder. */
const layerOf = (e: EncodedRow): Layer => (e.row.encodable !== true || (e.row.unread?.length ?? 0) > 0 ? 'gate' : 'encoder');

/** A row this lane did not assert, as a context row: its fence, under the reason it was refused for. */
const refusedOfRow = (model: Model, e: EncodedRow, refusal: Refusal, layer: Layer = layerOf(e)): RowClass =>
  refusedClassOf(e.row, refusal, { model }, layer);

/**
 * One script was sent over these units: its class, and the rows it asserts. The axioms among them decide
 * what is `pinned` (the released stated values are not among them: they pin nothing here).
 */
function sentOver(
  rollup: ClassRollup,
  model: Model,
  units: readonly Unit[],
  script: { scriptClass: () => ScriptClass },
): void {
  rollup.guard((r) =>
    r.add(
      script.scriptClass(),
      units.flatMap(rowsOf).filter((e) => e.encoded !== undefined).map((e) => classOfRow(model, e)),
      () => pinnedSymbolsOf(model, units.filter((u) => u.kind === 'axiom').map((u) => u.row)),
    ),
  );
}

/* ────────────────────────────── the run ─────────────────────────────────── */

/**
 * Is this axiom the binding of a feature the file states as a LITERAL?
 *
 * The default mode releases exactly these, and nothing else: a derived
 * feature's defining equation (`endurance = capacity * f / power`) is
 * STRUCTURE — it says how the model computes a quantity, not what value it
 * happens to take — and releasing it would let the solver satisfy a requirement
 * set by pretending the design has no equations in it. A `bind` edge and an
 * `assert constraint` are structure for the same reason.
 *
 * THE TEST IS SEMANTIC, NOT A TEST OF THE STORAGE FORM, and that distinction is
 * the whole correctness of the default mode. The mapper keeps a bare numeral as
 * a number and every other value expression as verbatim source text, so
 * `= 30.0`, `= - 30.0`, `= -(30.0)` and `= 2.0 * 5.0` arrive here in three
 * different shapes stating four values. A test that asked whether the text
 * parses as a numeral would release the first two and PIN the last two, and a
 * requirement set answered at a pinned value is the other question entirely —
 * `{k >= 20, k <= 100}` over `k = 2.0 * 5.0` would come back as
 * `inconsistent`, an error and exit 1, over a set any design satisfies, while
 * the same file with `k = 10.0` came back consistent. Two spellings of one
 * number must not give opposite verdicts.
 *
 * So a feature value is a STATED VALUE when its expression is CLOSED — it reads
 * no feature but the one it defines — and STRUCTURE when it is open. That is
 * exactly the distinction the release is about: `endurance = capacity * f /
 * power` says how the model COMPUTES a quantity and releasing it would let the
 * solver satisfy a requirement set by pretending the design has no equations in
 * it, while `k = 2.0 * 5.0` says what `k` is and nothing else. `row.vars` is
 * the gathered read set of the row's own body, so the question is asked of the
 * relation this lane actually asserts rather than of the bytes it came from.
 *
 * Of a body no gate or encoder reads, the read set is short: `= sum(w.m)` or
 * `= max(y, 2.0)` lists nothing but its own feature. Released as a stated value
 * it was gone, and the sum of two parts of at least 1.5 each had no least. So
 * the text has to be about no feature either ({@link aboutOf}).
 *
 * What a run releases of these is what the design states ({@link isDesignValueAxiom}).
 */
export function isLiteralValueAxiom(model: Model, row: Obligation): boolean {
  if (row.role !== 'axiom' || row.source !== 'feature-value') return false;
  // A binding read in a redefinition's context states the binding's value.
  const raw = model.get(row.instance?.baseId ?? row.element.id)?.attrs.value;
  if (raw === undefined || raw === null) return false;
  if (typeof raw === 'number' || typeof raw === 'boolean') return true;
  if (typeof raw !== 'string' || raw.trim() === '') return false;
  // `= Size::big`, one of an enumeration, says which number it is as `= 2.0` does.
  const isLiteral = (f: ElementId): boolean => model.get(f)?.eClass === 'EnumerationUsage';
  if (!row.vars.every((v) => v.qualifiedName === row.element.qualifiedName || isLiteral(v.featureId))) return false;
  const id = row.instance?.baseId ?? row.element.id;
  const about = aboutOf(model, id);
  return about !== undefined && !about.nothing && [...about.features].every((f) => f === id || isLiteral(f));
}

/**
 * Is it a value the DESIGN states, which is what a question about any design releases? A limit a requirement states, a constant of a
 * package and a number of an enumeration are no design's: `attribute top : Real = 4.0; require constraint { e.m <= top }` asks for 4.0, and a set asked with `top`
 * released was "consistent" whatever it demands. `consistency` and `bounds --free all` release by this one rule.
 */
export function isDesignValueAxiom(model: Model, row: Obligation): boolean {
  if (!isLiteralValueAxiom(model, row)) return false;
  const el = model.get(row.instance?.baseId ?? row.element.id);
  // One of an enumeration is the number it is: `enum big = 2.0;`.
  return el === undefined || (el.eClass !== 'EnumerationUsage' && !standsOutright(model, el));
}

const heldReadings = new WeakMap<Model, { rev: number; reading: Model }>();
/** The reading `model`, with the worklist `rows`, for a question that releases what the design states ({@link limitsStated}). */
export function limitsHeld(model: Model, rows: readonly Obligation[]): Model {
  const hit = heldReadings.get(model);
  if (hit !== undefined && hit.rev === model.rev) return hit.reading;
  const reading = limitsStated(model, new Set(rows.filter((r) => isDesignValueAxiom(model, r)).map((r) => r.instance?.baseId ?? r.element.id)));
  heldReadings.set(model, { rev: model.rev, reading });
  if (reading !== model) heldReadings.set(reading, { rev: reading.rev, reading });
  return reading;
}

/**
 * The axioms this requirement set can reach, by shared symbols.
 *
 * The same closure `judgeBySmt` computes, and sound for the same reason:
 * assertions that share no variable with the set, directly or transitively,
 * factorise, so a satisfying assignment for one can always be pasted onto a
 * satisfying assignment for the other. Dropping them changes neither
 * satisfiability nor unsatisfiability — and keeping them would put the whole
 * model's facts into every core and every witness, so a reader asking about the
 * mass requirement would be handed the data link's frequency.
 *
 * A refused axiom has no symbols to connect through and is not carried at all:
 * it is reported under `refused`, where a reader can see it, and it cannot
 * enter a core because nothing asserted it. What it may still do is EXCLUDE a
 * satisfying point, so the set's reach is tested against it afterwards
 * ({@link refusedReach}), by the features and symbols it would have read.
 */
function reachableAxioms(axioms: readonly Unit[], seeds: readonly Unit[]): Unit[] {
  const reached = new Set<string>();
  for (const s of seeds) for (const r of readsOf(s)) reached.add(r);
  const kept: Unit[] = [];
  const taken = new Set<Unit>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const a of axioms) {
      if (taken.has(a)) continue;
      const reads = readsOf(a);
      if (!reads.some((r) => reached.has(r))) continue;
      taken.add(a);
      kept.push(a);
      for (const r of reads) reached.add(r);
      grew = true;
    }
  }
  return kept;
}

/** A refused row, in the shape the report lists it under. */
function refusalOf(row: EncodedRow, requirement: string | null): RefusedRelation {
  return {
    id: row.row.element.id,
    qualifiedName: row.row.element.qualifiedName,
    expression: row.row.expression,
    reason: row.refusal?.reason ?? 'unparseable',
    detail: row.refusal?.detail ?? 'the relation was not encoded',
    requirement,
  };
}

/**
 * Decide whether every requirement on each subject can hold at once.
 *
 * Asynchronous only because the solver is. Everything else is a pure function
 * of the model and the options.
 */
/** Everything a run needs before a solver is involved, and after the release. */
interface Prepared {
  /** The feature values released because they are literals, sorted. */
  released: string[];
  /** Those names, and that of each instance the value was the value of ({@link releasedRows}). */
  free: ReadonlySet<string>;
  /** The structural axioms, encoded. */
  axiomUnits: Unit[];
  /** Structural axioms nothing could encode. */
  axiomsRefused: RefusedRelation[];
  /**
   * EVERY refused axiom, each with what it would have read — by feature and by
   * symbol ({@link refusalReaches}), never only by the symbol a refused row was
   * given — for {@link refusedReach}.
   */
  axiomsRefusedReach: Array<{ relation: RefusedRelation; reach: RefusalReach; row: EncodedRow; clauseVars: string[] }>;
  /** Each requirement's own relations, by requirement id. */
  clausesOf: Map<ElementId, EncodedRow[]>;
  contracts: Contract[];
  /** The whole worklist: the guarantees `--with-values` reads at the model's values. */
  rows: Obligation[];
}

/**
 * The pure half of a run: release, encode, and file each relation on the side
 * of the question it stands on.
 *
 * Separated from the deciding half because BOTH halves are needed even when
 * there is no solver. A tool-absent run still has to say how many requirements
 * it did not decide and on which subjects — "0 requirement(s) on 0 subject(s)"
 * over a file full of requirements is a census of nothing dressed as a census
 * of the model, and it is exactly how an absent solver would read as an empty
 * model.
 */
function prepare(model: Model, withValues: boolean, back?: Back): Prepared {
  const stated = obligationsOf(model);
  // What a part and a limit have of one definition is let go of for the part alone.
  const held = withValues ? model : limitsHeld(model, stated);
  if (held !== model) return prepare(held, withValues, back);

  // THE RELEASE. Everything that carries a literal value goes, unless the
  // caller asked for the other question — see {@link isDesignValueAxiom}.
  const literalRows = stated.filter((r) => isDesignValueAxiom(model, r));
  const released = withValues
    ? []
    : [...new Set(literalRows.map((r) => r.element.qualifiedName))].sort();
  // Each instance's value is its own once released, and what a special or a part asserts of it is of no other ({@link releasedRows}).
  const { model: reading, rows: filed, free } = releasedRows(model, stated, new Set(released), { ids: new Set(withValues ? [] : literalRows.map((r) => r.instance?.baseId ?? r.element.id)) });
  const asked = askedBack(askedRows(reading, filed), back, released.length > 0);
  const rows = [...asked, ...listedNumberRows(reading, asked)];
  const releasedIds = new Set(withValues ? [] : literalRows.map((r) => r.element.id));

  const encoded = new Map<Obligation, EncodedRow>();
  for (const row of rows) encoded.set(row, encodeRow(row, free));

  // The structural axioms: every axiom row that survived the release.
  const axiomUnits: Unit[] = [];
  const axiomsRefused: RefusedRelation[] = [];
  const axiomsRefusedReach: Prepared['axiomsRefusedReach'] = [];
  for (const row of rows) {
    if (row.role !== 'axiom') continue;
    if (releasedIds.has(row.element.id) || (row.source === 'feature-value' && isFreedValueAxiom(row, free))) continue;
    // Released, a number that a flow may replace is as any other, and what the flow says is asked beside ({@link ./there-is}).
    if (!withValues && row.source === 'feature-value' && model.get(row.element.id.split('@')[0]!)?.attrs.isNumberOpen === true) continue;
    const e = encoded.get(row);
    if (!e) continue;
    if (!e.encoded) {
      const relation = refusalOf(e, null);
      axiomsRefused.push(relation);
      // What the check reads of the clause, whole: every conjunct's features, not only this one's.
      const key = clauseRowIdOf(model, row.element.id);
      const clauseVars = rows
        .filter((r) => r.role === 'axiom' && clauseRowIdOf(model, r.element.id) === key)
        .flatMap((r) => r.vars.map((v) => v.qualifiedName));
      axiomsRefusedReach.push({ relation, reach: reachOfRow(e.row, e.vars.map((v) => v.qualifiedName)), row: e, clauseVars });
      continue;
    }
    axiomUnits.push(unitOf(e, 'axiom', null));
  }

  // The requirement clauses, indexed by the requirement they belong to. A row
  // whose role is `axiom` is context even when it sits inside a requirement
  // body (`assert constraint`), so it is not here: the tracking literals are
  // for what the requirement ASKS, not for what it takes as given.
  // A clause read in a context that binds its subject (`satisfy R by p`) is R's
  // too: a set over R's subject answers for p as well. The synthetic
  // `no-formal-clause` row is not a relation and no gate refused it: it is a
  // requirement with prose and no body, counted on its own further down.
  const { members, rowsOf } = requirementReadings(reading, contractsOf(model), rows);
  const clausesOf = new Map([...rowsOf].map(([id, its]) => [id, its.map((row) => encoded.get(row) ?? encodeRow(row, free))]));

  return {
    released,
    axiomUnits,
    axiomsRefused,
    axiomsRefusedReach,
    clausesOf,
    contracts: members,
    rows: [...rows],
    free,
  };
}

/**
 * The census of one requirement set, taken before any solver is asked.
 *
 * Shared by the deciding path and the tool-absent one, so the two cannot
 * disagree about how many requirements a subject has or which of their
 * relations a gate refused.
 */
function censusOf(
  contracts: readonly Contract[],
  clausesOf: ReadonlyMap<ElementId, EncodedRow[]>,
): {
  units: Unit[];
  refused: RefusedRelation[];
  /** The rows behind {@link refused}, each with the refusal it is listed under and the layer it was made on. */
  refusedRows: Array<{ row: EncodedRow; refusal: Refusal; layer: Layer }>;
  requirements: ConsistencyRequirement[];
  noFormalClause: number;
  /** Every contract that carries an asserted antecedent, and what it is. */
  conditional: Array<{ contract: Contract; premises: EncodedRow[] }>;
} {
  const units: Unit[] = [];
  const refused: RefusedRelation[] = [];
  const refusedRows: Array<{ row: EncodedRow; refusal: Refusal; layer: Layer }> = [];
  const requirements: ConsistencyRequirement[] = [];
  const conditional: Array<{ contract: Contract; premises: EncodedRow[] }> = [];
  let noFormalClause = 0;
  for (const contract of contracts) {
    const all = clausesOf.get(contract.id) ?? [];
    let asserted = 0;
    let turnedDown = 0;
    // One reading of the requirement per context it is read in — its own, and
    // each `satisfy R by p` that reads it differently — each its assumptions
    // over its own goals: p's assumption is no premise of R's own reading.
    const readings = new Map<string, EncodedRow[]>();
    for (const c of all) {
      const key = c.row.requirement?.id ?? contract.id;
      const list = readings.get(key);
      if (list) list.push(c);
      else readings.set(key, [c]);
    }
    for (const clauses of readings.values()) {
      const premises = clauses.filter((c) => c.row.role === 'premise');
      const goals = clauses.filter((c) => c.row.role !== 'premise');
      // AN ANTECEDENT NOBODY ENCODED IS NOT AN ANTECEDENT THAT IS TRUE. Dropping
      // it from the implication would leave `G` asserted where the file states
      // `A ⇒ G` — strictly the stronger claim — and a requirement set can be
      // called inconsistent on the strength of a demand the model never made.
      // The whole requirement stands down instead: every relation of it is
      // listed under `refused`, where the count travels with the verdict, and
      // dropping conjuncts is the direction UNSAT survives.
      const brokenPremise = premises.find((p) => !p.encoded);
      for (const clause of clauses) {
        if (clause.encoded && brokenPremise === undefined) {
          asserted += 1;
        } else if (clause.encoded && brokenPremise !== undefined) {
          const why = brokenPremise.refusal?.reason ?? 'unparseable';
          refusedRows.push({
            row: clause,
            refusal: { reason: why, detail: brokenPremise.refusal?.detail ?? 'the relation was not encoded' },
            layer: layerOf(brokenPremise),
          });
          refused.push({
            ...refusalOf(clause, contract.qualifiedName),
            reason: why,
            detail:
              `nothing asserted it: the \`assume\` clause it stands under ` +
              `(\`${brokenPremise.row.expression}\`) was refused (${why}), and a guarantee asserted ` +
              `without the assumption it is conditioned on is a stronger claim than the model makes`,
          });
          turnedDown += 1;
        } else {
          refusedRows.push({
            row: clause,
            refusal: clause.refusal ?? { reason: 'unparseable', detail: 'the relation was not encoded' },
            layer: layerOf(clause),
          });
          refused.push(refusalOf(clause, contract.qualifiedName));
          turnedDown += 1;
        }
      }
      if (brokenPremise === undefined) {
        for (const goal of goals) {
          if (goal.encoded) units.push(unitOf(goal, 'guarantee', contract, premises));
        }
        const encodedPremises = premises.filter((p) => p.encoded !== undefined);
        if (encodedPremises.length > 0 && goals.some((g) => g.encoded !== undefined)) {
          conditional.push({ contract, premises: encodedPremises });
        }
      }
    }
    if (asserted + turnedDown === 0) noFormalClause += 1;
    requirements.push({
      id: contract.id,
      qualifiedName: contract.qualifiedName,
      shortId: contract.shortId,
      ...(contract.declaredName !== undefined ? { declaredName: contract.declaredName } : {}),
      asserted,
      refused: turnedDown,
    });
  }
  return { units, refused, refusedRows, requirements, noFormalClause, conditional };
}

/**
 * The census a run with NO SOLVER can still take, with every set undecided.
 *
 * The same shape `checkConsistency` returns, so the report above it does not
 * branch: every group is `inconclusive` under the code the caller names, the
 * requirement and refusal counts are real, and nothing was decided — which is
 * exit 2 by {@link ConsistencyResult} carrying no `consistent` group at all.
 */
export function consistencyCensus(
  stated: Model,
  opts: { subjectId?: ElementId; withValues?: boolean; minimize?: boolean; maxCore?: number },
  undecided: { code: string; detail: string },
): ConsistencyResult {
  const withValues = opts.withValues === true;
  const model = withValues ? askedOfEach(stated) : stated;
  const prepared = prepare(model, withValues);
  const groups = groupBySubject(model, prepared.contracts, opts.subjectId);
  const out: ConsistencyGroup[] = [];
  for (const { group, sets } of askedOf(model, groups, prepared, withValues)) {
    const census = censusOf(group.contracts, new Map([...new Set(sets.flatMap((set) => [...clausesIn(set).keys()]))].map((id) => [id, sets.flatMap((set) => clausesIn(set).get(id) ?? [])])));
    out.push({
      subject: group.subject,
      requirements: census.requirements,
      outcome: 'inconclusive',
      code: undecided.code,
      detail: `${undecided.detail}. ${refusedSentence(census.refused)}`,
      core: [],
      minimized: false,
      coreLabel: coreLabelOf(false),
      unengageable: [],
      witness: [],
      witnessConfirmed: false,
      refused: census.refused,
      noFormalClause: census.noFormalClause,
      fragment: 'qf-lra',
      logic: '',
      checks: 0,
    });
  }
  return {
    groups: out,
    withValues,
    minimize: opts.minimize === true,
    maxCore: opts.maxCore ?? DEFAULT_MAX_CORE,
    released: prepared.released,
    refused: distinctRefusals([...prepared.axiomsRefused, ...out.flatMap((g) => g.refused)]),
    unengageable: [],
    requirements: new Set(out.flatMap((g) => g.requirements.map((r) => r.id))).size,
    noFormalClause: distinctProseOnly(out),
    axiomsConsistent: true,
    axiomCore: [],
    checks: 0,
    timeoutMs: undefined,
  };
}

/**
 * The refused relations of a whole run, each listed ONCE.
 *
 * A contract about a supertype is a member of every subtype's group, so a list
 * built by concatenating the groups counts its refusals once per group it
 * appears in. `requirements` above has always been deduplicated; these two
 * figures are read beside it, and three figures over the same model that
 * disagree about how big it is are worse than any one of them being wrong.
 */
function distinctRefusals(refused: readonly RefusedRelation[]): RefusedRelation[] {
  const seen = new Set<ElementId>();
  const out: RefusedRelation[] = [];
  for (const r of refused) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    out.push(r);
  }
  return out;
}

/** How many DISTINCT requirements carry prose and no relation, over a run. */
function distinctProseOnly(groups: readonly ConsistencyGroup[]): number {
  const prose = new Set<ElementId>();
  for (const g of groups) {
    for (const r of g.requirements) if (r.asserted + r.refused === 0) prose.add(r.id);
  }
  return prose.size;
}

/** How many specials with a number of their own one run asks whether they meet a set. */
const MOST_SPECIALS = 24;

/** Does something other than a value say something of what is not any one of the type `g` is about? Of a part of it, then, that may say more than the type. */
function saysOfAnother(model: Model, g: ConsistencyGroup, { rows, free }: Prepared): boolean {
  const type = g.subject?.typeId;
  if (type == null) return false;
  const own = [type, ...generalizationsOf(model, type).map((t) => t.id)].map((id) => `${effectiveQualifiedName(model, id)}::`);
  return rows.some((r) => r.role === 'axiom' && !(r.source === 'feature-value' && isFreedValueAxiom(r, free)) && r.vars.some((v) => !own.some((name) => v.qualifiedName.startsWith(name))));
}

export async function checkConsistency(
  stated: Model,
  opts: ConsistencyOptions,
  /**
   * `needed`: of the parts of a type, those only are asked of which there has to be one. `among`: these requirements alone are asked, of any
   * one of their type alone. `each`: with the values released too, a requirement on every one of a type is asked of each part. `back`: what
   * is withheld for what is said of another part alone is asked ({@link ./asked-back}). `atPlaces`: of a group with a part that has a
   * reading of its own, those readings alone are asked, and it is put in here.
   */
  asked: { needed?: boolean; among?: ReadonlySet<ElementId>; each?: boolean; back?: Back; atPlaces?: Set<string> } = {},
): Promise<ConsistencyResult> {
  const { needed = false, among, each = false, back, atPlaces } = asked;
  const withValues = opts.withValues === true;
  // At the values of the model a requirement on every one of a type is asked of each at its own.
  const model = (withValues || each) && among === undefined ? askedOfEach(stated, needed) : stated;
  const minimize = opts.minimize === true;
  const maxCore = opts.maxCore ?? DEFAULT_MAX_CORE;
  const timeoutMs = opts.timeoutMs;
  const prepared = prepare(model, withValues, back);
  const { released, axiomUnits, axiomsRefused, axiomsRefusedReach } = prepared;
  const contracts = among === undefined ? prepared.contracts : prepared.contracts.filter((c) => among.has(c.id));
  const groups = groupBySubject(model, contracts, opts.subjectId);

  // STEP 0, once per run: is the model's own axiom set satisfiable at all? A
  // requirement set called inconsistent over a context that contradicts itself
  // would put the blame on the requirements, and the fault is in the facts.
  let checks = 0;
  let axiomsConsistent = true;
  let axiomCore: CoreMember[] = [];
  let axiomOutcome: CheckOutcome | null = null;
  // WHAT WAS SENT, as the constraint-class register reads it: every script of the run, beside each group's own.
  // A label — nothing below branches on it.
  const run = new ClassRollup('consistency');
  run.guard((r) => r.refuse(axiomsRefusedReach.map((a) => refusedOfRow(model, a.row, a.row.refusal ?? { reason: 'unparseable', detail: '' }))));
  if (axiomUnits.length > 0) {
    const script = scriptOf(axiomUnits);
    sentOver(run, model, axiomUnits, script);
    // Its status, reason and core are read; its model never is.
    axiomOutcome = await opts.backend.check(script.text, { timeoutMs, witness: false });
    checks += 1;
    axiomsConsistent = axiomOutcome.status === 'sat';
    if (axiomOutcome.status === 'unsat') {
      axiomCore = coreMembersOf(axiomOutcome.core, script.owners, script.types);
    }
  }

  // The numeric surface's reading of every relation at the model's values,
  // once per run and only when a set asks for it: its own refused clause, or a
  // conflict found at those values (`--with-values`).
  const readAtValues = (of: Model, rows: readonly Obligation[]): Pick<JudgeInput, 'checksAtValues' | 'violatedAtValues'> => {
    let swept: ReadonlyMap<ElementId, ConstraintCheck> | undefined;
    const checksAtValues = (): ReadonlyMap<ElementId, ConstraintCheck> => (swept ??= checksOfRows(checksByRow(checkConstraints(of)), rows));
    let violated: ReadonlySet<ElementId> | undefined;
    const violatedAtValues = (): ReadonlySet<ElementId> => {
      if (violated === undefined) {
        const guarantees = new Set(rows.filter((r) => r.role === 'obligation').map((r) => r.element.id));
        violated = new Set(
          [...checksAtValues().values()]
            .filter((c) => c.result === 'violated' && guarantees.has(c.id))
            .map((c) => c.id),
        );
      }
      return violated;
    };
    return { checksAtValues, violatedAtValues };
  };
  const atValues = new Map<Model, ReturnType<typeof readAtValues>>();

  const undecided = (g: ConsistencyGroup, why: string): ConsistencyGroup => {
    const open: ConsistencyGroup = { ...g, outcome: 'inconclusive', code: 'verification/not-evaluable', core: [], minimized: false, coreLabel: coreLabelOf(false), witnessConfirmed: false, detail: `${why}. ${refusedSentence(g.refused)}` };
    const classes = classesOf(g);
    return classes === undefined ? open : attachClasses(open, { ...classes, basis: 'none' });
  };
  const keyOf = (g: { subject: ConsistencyGroup['subject']; requirements: readonly { id: ElementId }[] }): string => [g.subject?.typeId, ...g.requirements.map((r) => r.id)].join(' ');
  const out: ConsistencyGroup[] = [];
  /** The subject of the one requirement of a set, where it says more of it than its type, `subject s : P { :>> load = 50.0; }`: not any P is meant. */
  const ofItsOwn = (contracts: readonly Contract[]): ElementId | undefined => {
    const s = contracts.length === 1 ? subjectOf(model, contracts[0]!.id) : undefined;
    return s !== undefined && model.children(s.id).some((c) => c.attrs.implicit !== true && isUsage(c.eClass)) ? s.id : undefined;
  };
  /** By group, what each of its sets is asked of. */
  const askedAbout: { things: readonly Asked[]; requirements: ReadonlySet<ElementId> }[][] = [];
  /** The groups at `at` that are undecided for a clause not read in a part, and the sets asked there. */
  const unread: { at: number; type: ElementId; sets: ReadonlySet<ElementId>[] }[] = [];
  for (const { group, sets: all, joint: together, same, whose, untold } of askedOf(model, groups, prepared, withValues, back)) {
    const placed = atPlaces === undefined ? [] : all.flatMap((set) => { const clauses = clausesAtPlaces(set); return clauses.size > 0 ? [{ ...set, clauses }] : []; });
    const [sets, joint]: [(AskedSet & { clauses?: ReadonlyMap<ElementId, EncodedRow[]> })[], AskedSet | undefined] = placed.length > 0 ? [placed, undefined] : [all, together];
    if (placed.length > 0) atPlaces!.add(keyOf({ subject: group.subject, requirements: group.contracts }));
    const inputOf = (set: (typeof sets)[number]): JudgeInput => {
      const { contracts, asked, own, at } = set;
      if (!atValues.has(asked)) atValues.set(asked, readAtValues(asked, own.rows));
      return {
        subject: group.subject,
        contracts,
        ...(at === undefined ? {} : { at: at.names }),
        isOfCertain: at !== undefined || whose !== undefined,
        clausesOf: set.clauses ?? clausesIn(set),
        axiomUnits: own.axiomUnits,
        axiomsRefused: own.axiomsRefused,
        axiomsRefusedReach: own.axiomsRefusedReach,
        axiomOutcome,
        axiomCore,
        model: asked,
        backend: opts.backend,
        timeoutMs,
        withValues,
        ...atValues.get(asked)!,
        released: own.free,
        minimize,
        maxCore,
        rollup: run,
      };
    };
    const judged = await judgeGroup(run, group.contracts, untold, sets.map(inputOf), joint && inputOf(joint));
    checks += judged.checks;
    out.push(judged);
    const type = group.subject?.typeId;
    askedAbout.push(sets.map((set) => ({
      things: set.at !== undefined || whose !== undefined ? (set.at?.names ?? whose!).map((name) => ({ name })) : type == null ? [] : [{ id: ofItsOwn(set.contracts) ?? type }],
      requirements: new Set(set.contracts.map((c) => c.id)),
    })));
    const mine = same ? sets : sets.filter((s) => s.at !== undefined);
    if (among !== undefined || judged.outcome !== 'inconclusive' || judged.refused.length === 0 || type == null || mine.length === 0) continue;
    unread.push({
      at: out.length - 1, type,
      sets: mine.map((set) => new Set(set.contracts.flatMap((c) => [c.id, ...(model.has(c.id) ? generalizationsOf(model, c.id).map((g) => g.id) : [])]))),
    });
  }

  // What reads something that is said of another part alone is asked again without that, and with all of it.
  const held = new Map(back !== undefined ? [] : prepared.rows.flatMap((r) => (r.apart?.isHeld === true ? [[r.element.id, r.apart.note] as const] : [])));
  const saidIn = (g: ConsistencyGroup): string => [...new Set(g.outcome === 'inconclusive' ? g.refused.flatMap((r) => held.get(r.id) ?? []) : [])].join('; ');
  if (out.some((g) => saidIn(g) !== '')) {
    const inFull = async (how: Back): Promise<Map<string, ConsistencyGroup>> => {
      const again = await checkConsistency(stated, opts, { ...asked, back: how });
      checks += again.checks;
      return new Map(again.groups.map((g) => [keyOf(g), g]));
    };
    const [without, all] = [await inFull('without'), await inFull('all')];
    for (const [i, g] of out.entries()) {
      const its = saidIn(g) === '' ? undefined : counts(without.get(keyOf(g)), all.get(keyOf(g)), (x) => x.outcome === 'inconsistent', (a, b) => a.outcome === b.outcome);
      if (its !== undefined && its.outcome !== 'inconclusive') out[i] = keepClasses({ ...its, detail: `${its.detail}. ${saidIn(g)}` }, its);
    }
  }

  // What is asked of a part is not read where something else says more of it. Where none of the type meets it, by what the type says, that
  // part does not. A run asks one set of each of several types, if nothing in the one would be asked of the type of the other as well.
  const adds = (from: ReadonlySet<ElementId>, to: ReadonlySet<ElementId>, type: ElementId): boolean =>
    prepared.contracts.some((c) => from.has(c.id) && !to.has(c.id) && c.subject?.typeId != null && conforms(model, type, c.subject.typeId));
  for (let left = unread; left.length > 0; left = left.filter((u) => u.sets.length > 0)) {
    const together: typeof unread = [];
    for (const u of left) if (!together.some((x) => adds(x.sets[0]!, u.sets[0]!, u.type) || adds(u.sets[0]!, x.sets[0]!, x.type))) together.push(u);
    const round = together.map((u) => ({ u, ids: u.sets.shift()! }));
    const any = askedOfAny(model, round.map((x) => x.ids));
    if (any === undefined) continue;
    const again = await checkConsistency(any.reading, opts, { needed: true, among: new Set(any.of.flatMap((ids) => [...ids])) });
    checks += again.checks;
    for (const { u } of round.filter((x) => any.of.includes(x.ids))) {
      const none = again.groups.find((g) => g.subject?.typeId === u.type);
      if (none?.outcome !== 'inconsistent' || none.core.some((c) => model.get(c.id.split('@')[0]!)?.attrs.defaultValue === true)) continue;
      out[u.at] = { ...none, requirements: out[u.at]!.requirements, detail: `no \`${out[u.at]!.subject?.typeRef ?? ''}\` at all meets it: ${none.detail}` };
      u.sets.length = 0;
    }
  }

  const spareIn = (g: ConsistencyGroup): string[] => {
    const reading = withValues ? model : askedOfEach(stated);
    return [...new Set(g.core.flatMap((c) => askedOfSpare(reading, c.id) ?? []))].map((part) => `\`${effectiveQualifiedName(reading, part.id)}\``);
  };
  const spareUnmet = (g: ConsistencyGroup): string => `${spareIn(g).join(', ')} does not meet what is asked of it, and there need not be one: whether the design has it is not said`;
  // A set that holds, or does not, only while a flow has carried nothing: the same is asked with it as an equality.
  const equal = out.some((g) => g.outcome !== 'inconclusive') ? flowsAsEqualities(model) : undefined;
  if (equal !== undefined) {
    const others = await checkConsistency(equal, opts, { needed: true, among });
    checks += others.checks;
    const outcomes = new Map(others.groups.map((g) => [keyOf(g), g.outcome]));
    let all: readonly Obligation[] | undefined;
    const askedOf = (g: ConsistencyGroup): FlowsAsked => {
      all ??= obligationsOf(equal);
      const its = new Set(g.requirements.map((r) => r.id));
      return { all, rows: all.filter((r) => its.has(r.instance?.requirementId ?? r.requirement?.id ?? '')) };
    };
    const changed = out.filter((g) => g.outcome !== 'inconclusive' && outcomes.get(keyOf(g)) !== g.outcome);
    const other = new Set(await changedByFlows(model, changed, askedOf, async (reading) => {
      const again = await checkConsistency(reading, opts, { needed: true, among });
      checks += again.checks;
      const its = new Map(again.groups.map((g) => [keyOf(g), g.outcome]));
      return (g) => its.get(keyOf(g)) === g.outcome;
    }, (g) => withValues && g.outcome === 'inconsistent'));
    for (const [i, g] of out.entries()) {
      if (!other.has(g)) continue;
      out[i] = undecided(g, flowSentence(model, askedOf(g)));
    }
  }

  // What any one of a type can meet, the parts of that type may not be able to meet in one design: an assertion can join two of them, `c.y ==
  // d.y + 1.0`, or say more of one.
  if (!withValues && !needed && !each && among === undefined && out.some((g) => g.outcome === 'consistent' && g.subject?.typeId != null)) {
    const joined = out.flatMap((g, i) => (g.outcome === 'consistent' && saysOfAnother(model, g, prepared) ? [i] : []));
    const inOne = async (needed: boolean): Promise<Map<string, ConsistencyGroup>> => {
      const again = await checkConsistency(stated, opts, { needed, each: true });
      checks += again.checks;
      return new Map(again.groups.map((g) => [keyOf(g), g]));
    };
    const all = joined.length === 0 ? undefined : await inOne(false);
    const open = joined.filter((i) => all!.get(keyOf(out[i]!))?.outcome !== 'consistent');
    const has = open.length === 0 ? undefined : await inOne(true);
    for (const i of open) {
      const [g, some, sure] = [out[i]!, all!.get(keyOf(out[i]!)), has!.get(keyOf(out[i]!))];
      const unsaid = [sure, some].find((x) => x?.outcome === 'inconclusive');
      const anyCan = `any one \`${g.subject?.typeRef ?? ''}\` can meet it, and whether all of them in the design can is not decided`;
      if (sure?.outcome === 'inconsistent') out[i] = sure;
      else if (unsaid !== undefined) out[i] = keepClasses({ ...unsaid, detail: `${anyCan}: ${unsaid.detail}` }, unsaid);
      else if (some?.outcome === 'inconsistent') out[i] = undecided(g, spareUnmet(some));
      else out[i] = undecided(g, anyCan);
    }
  }

  // A part there may be none of, or a variant that may not be the one chosen, can break what is asked of each while the design without it
  // does not: the set is asked again of those only that have to be there.
  if (withValues && !needed) {
    const broken = out.flatMap((g, i) => (g.outcome === 'inconsistent' && spareIn(g).length > 0 ? [i] : []));
    const again = broken.length === 0 ? undefined : await checkConsistency(stated, opts, { needed: true, among });
    checks += again?.checks ?? 0;
    for (const i of broken) {
      const g = out[i]!;
      const its = again!.groups.find((x) => keyOf(x) === keyOf(g));
      out[i] = its?.outcome === 'inconsistent' ? its : undecided(g, spareUnmet(g));
    }
  }

  // At the values of the model a set is asked of what it is about. One that another requirement requires of something else, `require g {
  // subject t = p.spare; }`, is not read there, and that it holds of any one says nothing of the values of that.
  if (withValues) {
    const elsewhere = new Map(requiredIn(model).flatMap((r) => (r.subject === undefined ? [] : [[r.requirement, r] as const])));
    for (const [i, g] of out.entries()) {
      const r = g.outcome === 'consistent' ? g.requirements.map((x) => elsewhere.get(x.id)).find((x) => x !== undefined) : undefined;
      if (r === undefined) continue;
      out[i] = undecided(g, `\`${effectiveQualifiedName(model, r.by.id)}\` requires \`${effectiveQualifiedName(model, r.requirement)}\` of \`${r.subject}\`, and it is not read at the values that has`);
    }
  }

  // A question about some of the parts, or some of the requirements, is asked to weigh another one, and is weighed there: it has no exit.
  const isWhole = !needed && !each && among === undefined && back === undefined;
  // THE EXIT, of a proof. That no design of a type meets a set stands on no default that one of the type has otherwise ({@link ./at-default}):
  // it is asked again of each there is.
  if (isWhole) {
    const defaults = new DefaultsRestedOn(stated, [], new Set());
    const typesOf = (i: number): ElementRecord[] => askedAbout[i]!.flatMap((a) => a.things.flatMap((t) => ('id' in t ? [stated.require(t.id)] : [])));
    const restsOn = (g: ConsistencyGroup, types: readonly ElementRecord[]): AtDefault[] => {
      const isDefault = (id: ElementId): [ElementId, ElementRecord][] => { const f = statingOf(stated, id); return f?.attrs.defaultValue === true ? [[f.id, f]] : []; };
      const used = new Map(g.core.flatMap((c) => isDefault(c.id.split('@')[0]!)));
      // And what a part is by default, on the way to what the set reads or what anything of the core does: `ref part r : L default = lampA;`.
      const defs = sharedDefinitions(stated);
      const onTheWay = (at: ElementId, steps: readonly string[], seen = new Set<string>()): void => steps.forEach((_, k) => {
        const name = steps.slice(0, k + 1).join('.');
        const d = seen.has(name) ? undefined : defs.denote(at).get(name);
        const f = d && statingOf(stated, d.feature.id);
        seen.add(name);
        if (f === undefined) return;
        for (const [id, x] of isDefault(f.id)) used.set(id, x);
        // One that is given another one, `ref part r2 : L = r;`, is what that is: by its names where it stands, or in what that is in.
        const by = typeof f.attrs.value === 'string' ? namesOf(f.attrs.value.trim()) : undefined;
        for (let j = k; by !== undefined && j >= 0; j--) if (defs.denote(at).has([...steps.slice(0, j), by[0]!].join('.'))) { onTheWay(at, [...steps.slice(0, j), ...by], seen); break; }
      });
      const [its, core] = [new Set(g.requirements.map((r) => r.id)), new Set(g.core.map((c) => c.id))];
      for (const r of types.length === 0 ? [] : prepared.rows) {
        const isAsked = its.has(r.requirement?.id ?? '');
        if (!isAsked && !core.has(r.element.id)) continue;
        const home = r.instance?.contextId ?? stated.get(r.element.id)?.ownerId;
        const homes = isAsked ? types.map((t) => t.id) : home == null || !stated.has(home) ? [] : [home, ...types.filter((t) => generalizationsOf(stated, t.id).some((x) => x.id === home)).map((t) => t.id)];
        for (const at of homes) for (const v of r.vars) onTheWay(at, v.path.split('.').slice(isAsked ? 1 : 0, -1));
      }
      return types.flatMap((type) => [...used.values()].flatMap((f) => defaults.ofType(type, f) ?? []));
    };
    const resting = out.map((g, i) => (g.outcome === 'inconsistent' ? restsOn(g, typesOf(i)) : []));
    if (resting.some((r) => r.length > 0)) {
      // It asks each part, which asks no more, and at values the same with the numbers released, which asks each part at most. The second
      // is a whole question with an exit of its own: that none can meet the set with no number stated may rest on a default as well.
      const ask = async (values: boolean, how: { needed?: boolean; each?: boolean; atPlaces?: Set<string> }): Promise<Map<string, ConsistencyGroup>> => {
        const again = await checkConsistency(stated, { ...opts, withValues: values }, how);
        checks += again.checks;
        return new Map(again.groups.map((g) => [keyOf(g), g]));
      };
      // What no numbers at all can meet, these cannot.
      const loose = withValues ? await ask(false, {}) : undefined;
      const isNever = (g: ConsistencyGroup): boolean => loose?.get(keyOf(g))?.outcome === 'inconsistent';
      // A part that is asked at its own values and cannot meet them is one, whatever the others have.
      const ofPlaces = new Set<string>();
      let its: Map<string, ConsistencyGroup> | undefined;
      // And a special that has another number is asked at that, with each special of it that has another one again.
      let left = MOST_SPECIALS;
      const asked = new Map<string, Promise<boolean>>();
      const noneMeets = async (rests: readonly AtDefault[], set: ReadonlySet<ElementId>): Promise<boolean> => {
        for (const { id } of rests.flatMap((r) => r.otherwise)) {
          if (id === undefined || !isDefinition(stated.require(id).eClass)) return false;
          const key = [id, ...set].join(' ');
          if (!asked.has(key)) asked.set(key, left-- <= 0 ? Promise.resolve(false) : (async () => {
            const again = await checkConsistency(stated, { ...opts, subjectId: id }, { among: set });
            checks += again.checks;
            const its = again.groups.find((x) => x.subject?.typeId === id);
            return its?.outcome === 'inconsistent' && noneMeets(restsOn(its, [stated.require(id)]), set);
          })());
          if (!(await asked.get(key)!)) return false;
        }
        return true;
      };
      for (const [i, rests] of resting.entries()) {
        if (rests.length === 0 || isNever(out[i]!)) continue;
        const [about, ...more] = askedAbout[i]!;
        if (more.length === 0 && await noneMeets(rests, about!.requirements)) {
          const others = [...new Set(rests.flatMap((r) => r.otherwise.map((o) => `\`${o.place}\``)))];
          out[i] = keepClasses({ ...out[i]!, detail: `${out[i]!.detail}. Nor does one that has another number meet it: ${others.slice(0, 3).join(', ')}${others.length > 3 ? ` and ${others.length - 3} more` : ''}` }, out[i]!);
          continue;
        }
        its ??= await ask(withValues, { needed: true, each: true, atPlaces: ofPlaces });
        const there = its.get(keyOf(out[i]!));
        out[i] = there?.outcome === 'inconsistent' && (ofPlaces.has(keyOf(there)) || restsOn(there, typesOf(i)).length === 0) ? there : undecided(out[i]!, `none meets them that has the defaults they ${atDefaultSentence(rests).replace(/^holds at/, 'are read at:')}; whether one of the others does is not decided`);
      }
    }
  }

  // THE EXIT. That the requirements can hold together is said of a thing, and all that is said of that one has to be read ({@link ./there-is}).
  if (isWhole) {
    let swept: ReadonlyMap<ElementId, ConstraintCheck> | undefined;
    let open: ReadonlySet<ElementId> | undefined;
    const filed = obligationsOf(stated);
    const defs = sharedDefinitions(stated);
    const readsAlike = (r: Obligation, place: string): boolean => {
      const at = placeNamed(stated, place)?.feature.id ?? stated.resolveQualifiedName(place)?.id;
      return at !== undefined && r.readsAnything !== true && (r.unreadDeps ?? []).length === 0 && r.vars.every((v) => { const d = defs.denote(at).get(v.path); return d !== undefined && defs.symbolOf(d) === v.qualifiedName; });
    };
    /** The check holds it true at the values the model states, and none of those it reads is released here. */
    const isMet = (id: ElementId): boolean => {
      // One conjunct, `c#1`, is met where all of them are; and one read at a place, `c@P::p`, that has no row of its own there, as it is
      // written, where it reads the same values.
      const [written, place] = [id.replace(/[#@].*$/, ''), id.includes('@') ? id.slice(id.indexOf('@') + 1) : undefined];
      // Which numbers a value of an enumeration may be, a set asserts itself.
      const el = stated.get(written);
      if (el !== undefined && isListedNumber(stated, el)) return true;
      swept ??= checksByRow(checkConstraints(stated));
      const its = filed.filter((r) => r.element.id === id);
      const own = swept.get(place === undefined ? written : `${written}@${place}`);
      const asWritten = own !== undefined || its.length > 0 || place === undefined ? [] : filed.filter((r) => r.instance === undefined && r.element.id.replace(/#.*$/, '') === written);
      const check = own ?? (asWritten.length > 0 && asWritten.every((r) => readsAlike(r, place!)) ? swept.get(written) : undefined);
      if (check?.result !== 'satisfied') return false;
      if (withValues) return true;
      open ??= new Set(filed.filter((r) => isDesignValueAxiom(stated, r)).map((r) => r.instance?.baseId ?? r.element.id));
      const read = [...its, ...asWritten];
      return read.length > 0 && !read.flatMap((r) => [...r.vars.map((v) => v.featureId), ...(r.unreadDeps ?? [])]).some((f) => [f, ...redefinedClosure(stated, stated.require(f)).map((g) => g.id)].some((g) => open!.has(g)));
    };
    const asks = out.map((g, i) => (g.outcome !== 'consistent' ? [] : askedAbout[i]!.flatMap((a) => a.things.map((thing) => ({ thing, how: { freeAll: !withValues, among: a.requirements, isMet } })))));
    const prepared = preparedFor(stated, asks.flat());
    for (const [i, g] of out.entries()) {
      const its = prepared.splice(0, asks[i]!.length);
      for (const [k, { thing, how }] of asks[i]!.entries()) {
        const found = await whyNotKnown(stated, thing, how, opts.backend, timeoutMs, its[k]);
        checks += found.checks;
        if (found.why === undefined) continue;
        out[i] = undecided(g, found.why);
        break;
      }
    }
  }

  const refused = [...axiomsRefused];
  for (const g of out) refused.push(...g.refused);
  const unengageable: UnengageableRequirement[] = [];
  const engagedSeen = new Set<ElementId>();
  for (const g of out) {
    for (const u of g.unengageable) {
      if (engagedSeen.has(u.id)) continue;
      engagedSeen.add(u.id);
      unengageable.push(u);
    }
  }

  const result: ConsistencyResult = {
    groups: out,
    withValues,
    minimize,
    maxCore,
    released,
    refused: distinctRefusals(refused),
    unengageable,
    requirements: new Set(out.flatMap((g) => g.requirements.map((r) => r.id))).size,
    noFormalClause: distinctProseOnly(out),
    axiomsConsistent,
    axiomCore,
    checks,
    timeoutMs,
  };
  // The run is decided by z3 where the axiom check or any group's check answered; undecided, no solver verdict.
  const decided =
    axiomOutcome?.status === 'sat' || axiomOutcome?.status === 'unsat' || out.some((g) => g.outcome !== 'inconclusive');
  return attachClasses(result, run.statement({ scope: 'run', basis: decided ? 'solver' : 'none', z3: opts.backend.version }));
}

/* ─────────────────────────────── grouping ────────────────────────────────── */

/** One subject's contracts, before anything is asked of a solver. */
interface SubjectGroup {
  subject: ConsistencySubject | null;
  contracts: Contract[];
}

/**
 * Group the contracts by subject type, through `conforms`.
 *
 * The key is the subject TYPE — a contract about an `AirVehicle` and one about
 * a `Vehicle` are both about any air vehicle, so the air-vehicle group holds
 * both. That is what `conforms` means and it is the only grouping under which
 * the question has an answer a reader can act on: a requirement set is
 * inconsistent for a SUBJECT, and every requirement that reaches that subject
 * is part of it. The reverse direction is deliberately not taken — a `Vehicle`
 * group does not inherit an `AirVehicle` requirement, because a vehicle that is
 * not an air vehicle never has to meet it.
 *
 * Contracts with no subject at all form one group of their own, reported with a
 * `null` subject rather than dropped: a requirement with no subject is still a
 * requirement, and silently omitting it would let a file be called consistent
 * because the part nobody could group was never asked about.
 *
 * `--subject` NARROWS BY WHAT THE READER TYPED, not by what some contract
 * happened to name. Two spellings a reader reaches for first would otherwise
 * select nothing at all: the part usage the file writes after `subject` (which
 * every surface of this report prints beside the type), and a subtype no
 * contract names directly — the very case the promise "a type answers for its
 * subtypes" is about. A usage is narrowed through its declared type, and the
 * named type forms a group of its own even when no contract is written about
 * it, holding the requirements its supertypes state. Selecting nothing is left
 * as an EMPTY result for the caller to refuse by name: a run that quietly
 * reports the model states no requirement set, when what happened is that a
 * subject selected none of them, is a false statement about the file.
 */
function groupBySubject(
  model: Model,
  contracts: readonly Contract[],
  subjectId: ElementId | undefined,
): SubjectGroup[] {
  const narrow = subjectId === undefined ? undefined : typeNamed(model, subjectId);
  const typed = contracts.filter((c) => c.subject?.typeId != null);
  const untyped = contracts.filter((c) => c.subject?.typeId == null);
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const c of typed) {
    const id = c.subject!.typeId!;
    if (seen.has(id)) continue;
    seen.add(id);
    keys.push(id);
  }
  if (narrow !== undefined && !seen.has(narrow)) keys.push(narrow);
  const out: SubjectGroup[] = [];
  for (const typeId of keys) {
    if (narrow !== undefined && !conforms(model, typeId, narrow)) continue;
    const members = typed.filter((c) => conforms(model, typeId, c.subject!.typeId!));
    if (members.length === 0) continue;
    const first = members.find((c) => c.subject!.typeId === typeId);
    const named = model.get(typeId);
    out.push({
      subject: {
        // The type the reader named answers under its own name when no
        // contract writes a subject for it.
        name: first?.subject!.name ?? named?.declaredName ?? '',
        typeRef: first?.subject!.typeRef ?? named?.declaredName ?? null,
        typeId,
        typeQualifiedName: model.qualifiedName(typeId) || null,
      },
      contracts: members,
    });
  }
  // The subjectless group is answered only when nothing narrowed the run: a
  // reader who named a subject asked about that subject.
  if (untyped.length > 0 && subjectId === undefined) {
    out.push({ subject: null, contracts: untyped });
  }
  return out;
}

/** What is asked together in a group ({@link askedSets}), and the reading it is asked in. */
interface AskedSet {
  contracts: readonly Contract[];
  asked: Model;
  own: Prepared;
  /** The parts it is asked of, and the contexts that say so; for what is asked of any one of the type, none. */
  at?: NonNullable<AskedTogether['at']>;
}

/**
 * `model` as the set of `group` reads it: every requirement of it of the group's own subject. A W has one y, the one it has from
 * V, and what V's requirement asks of `s.y` is asked of that one, at the value a W has it at. Read each of its own type, `V::y`
 * and `W::y` were two unknowns, and `y >= 9.5` of every V beside `y <= 2.5` of a W was "consistent".
 *
 * What a `satisfy` names a part for is asked of that part, with what is asked of any one of its type, and read there ({@link askedSets}).
 */
function askedOf(model: Model, groups: readonly SubjectGroup[], prepared: Prepared, withValues: boolean, back?: Back): { group: SubjectGroup; sets: AskedSet[]; joint?: AskedSet; same: boolean; whose?: readonly string[]; untold: ReadonlyMap<ElementId, string> }[] {
  const readings = readOf(model, groups.map((g) => ({ requirements: g.contracts.map((c) => c.id), of: g.subject?.typeId })));
  const made = new Map<Model, Prepared>([[model, prepared]]);
  const preparedOf = (asked: Model): Prepared => {
    if (!made.has(asked)) made.set(asked, prepare(asked, withValues, back));
    return made.get(asked)!;
  };
  const split = askedSets(model, groups.map((g, i) => ({ typeId: g.subject?.typeId, contracts: g.contracts, isOfSpecial: readings[i] !== model })));
  const known = new Map(prepared.contracts.map((c) => [c.id, c]));
  return groups.map((group, i) => {
    const sets = split.of[i];
    const asWritten = (contracts: readonly Contract[]): AskedSet => ({ contracts, asked: readings[i]!, own: preparedOf(readings[i]!) });
    if (sets === undefined) return { group, sets: [asWritten(group.contracts)], same: split.same[i] === true, ...(split.whose[i] === undefined ? {} : { whose: split.whose[i] }), untold: split.untold };
    // What a definition says is asked by the requirements of it: it is there with them.
    const listed = (ids: ReadonlySet<ElementId>): Contract[] => [...known.values()].filter((c) => ids.has(c.id) || (!ids.has(c.id) && [...ids].some((id) => model.has(id) && isOnlyAskedBy(model, id, c.id))));
    const asked = ({ requirements, at }: AskedTogether): AskedSet => (at === undefined ? asWritten(group.contracts.filter((c) => requirements.has(c.id))) : { contracts: listed(requirements), asked: split.model, own: preparedOf(split.model), at });
    const joint = split.joint[i];
    return { group, same: false, untold: split.untold, sets: sets.map(asked), ...(joint === undefined ? {} : { joint: asked(joint) }) };
  });
}

/** Is `general` a requirement that `id` is of, and names what it is about, and so asks what that says? */
const isOnlyAskedBy = (model: Model, id: ElementId, general: ElementId): boolean => aboutOneNamed(model, id) && generalizationsOf(model, id).some((g) => g.id === general);

/**
 * The clauses the set of `group` answers for. One read for the subject of a requirement that specialises its own (`A in B`, of
 * an H2 where A is of any H) is asked where that requirement is: no H that is no H2 has to meet it.
 */
function clausesIn({ contracts, asked: model, own: { clausesOf }, at }: AskedSet): ReadonlyMap<ElementId, EncodedRow[]> {
  if (at !== undefined) return new Map([...clausesOf].map(([id, rows]) => [id, readAt(model, id, rows, at.contexts)]));
  const members = new Set(contracts.map((c) => c.id));
  const asked = (id: ElementId, row: Obligation): boolean => {
    const heir = model.get(row.instance?.contextId ?? '')?.eClass === 'Satisfy' ? undefined : requirementReadIn(model, row)?.id;
    return heir === undefined || heir === id || members.has(heir) || (model.has(id) && generalizationsOf(model, id).some((g) => g.id === heir));
  };
  return new Map([...clausesOf].map(([id, rows]) => [id, rows.filter((e) => asked(id, e.row) && model.get(e.row.instance?.contextId ?? '')?.attrs.asked !== true)]));
}

/** Of the clauses of a set those that are read at a part, and not as they are written; none of a requirement that has no such reading. */
function clausesAtPlaces(set: AskedSet): ReadonlyMap<ElementId, EncodedRow[]> {
  const isAtPart = ({ row }: EncodedRow): boolean => set.asked.get(row.instance?.contextId ?? '')?.eClass === 'Satisfy';
  return new Map([...clausesIn(set)].flatMap(([id, rows]) => { const its = rows.filter(isAtPart); return its.length === 0 ? [] : [[id, its] as const]; }));
}

/**
 * What the requirement `id` says at the parts `contexts` name. Each clause of it is read there, or is listed as one that is not: a row
 * that could not be read is filed where it is written, and left out here it made a set "consistent" by a design that breaks it; and a
 * demand whose assumption was left out was made of a part the text does not make it of, and "inconsistent" with the others.
 */
function readAt(model: Model, id: ElementId, rows: readonly EncodedRow[], contexts: ReadonlySet<ElementId>): EncodedRow[] {
  const clauseOf = ({ row }: EncodedRow): ElementId => row.instance?.baseId ?? row.element.id;
  const clauses = new Map<ElementId, EncodedRow>();
  for (const e of rows) if (e.row.instance === undefined || !clauses.has(clauseOf(e))) clauses.set(clauseOf(e), e);
  const isAsked = (context: ElementId): boolean => {
    const asked = model.get(context)?.target?.[0];
    return asked !== undefined && (asked === id || generalizationsOf(model, asked).some((g) => g.id === id));
  };
  return [...contexts].flatMap((context) => {
    const filed = rows.filter((e) => e.row.instance?.contextId === context);
    if (filed.length === 0 && !isAsked(context)) return [];
    const read = new Set(filed.map(clauseOf));
    const readings = [...new Set(filed.map((e) => e.row.requirement!.id))];
    // What the body of another `satisfy` adds is asked by that one, and not here.
    const isOfOther = (clause: ElementId): boolean => { const by = model.get(model.get(clause)?.ownerId ?? ''); return by?.eClass === 'Satisfy' && by.id !== context && by.id !== model.get(context)?.attrs.bodyOf; };
    return [...filed, ...[...clauses].filter(([clause]) => !read.has(clause) && !isOfOther(clause)).flatMap(([, e]) => {
      const refusal: Refusal = e.refusal ?? { reason: 'unread-definition', detail: `it is not read of \`${effectiveQualifiedName(model, model.get(context)?.source?.[0] ?? '')}\`` };
      // What is assumed is assumed of all that the requirement asks there.
      const of = e.row.role === 'premise' && readings.length > 0 ? readings : [`${e.row.requirement?.id ?? id}@${context}`];
      return of.map((reading): EncodedRow => ({ row: { ...e.row, requirement: { ...e.row.requirement!, id: reading } }, vars: e.vars, refusal }));
    })];
  });
}

/**
 * The TYPE a `--subject` REF narrows to: the element itself, or what it is
 * typed by.
 *
 * `subject uav : AirVehicle` puts `uav` in front of a reader on every row of
 * this report, so `--subject uav` is the spelling they reach for — and it is a
 * usage, not a type, so a conformance test against it matches nothing. Reading
 * through the usage's declared type is what makes the flag mean what it looks
 * like it means. A REF that is already a type is returned unchanged.
 */
function typeNamed(model: Model, subjectId: ElementId): ElementId {
  const el = model.get(subjectId);
  if (!el) return subjectId;
  if (/Definition$/.test(el.eClass)) return subjectId;
  return subjectTypeOf(model, el)?.id ?? subjectId;
}

/* ──────────────────────────── one requirement set ────────────────────────── */

interface JudgeInput {
  /** Is it asked of certain parts, and not of whatever is of the type? What is said of another one is no matter then. */
  isOfCertain?: boolean;
  subject: ConsistencySubject | null;
  contracts: readonly Contract[];
  /** The parts these are asked of, where that is not any one of the subject's type. */
  at?: readonly string[];
  /** The parts that are asked by themselves: their numbers are no part of this design. */
  others?: readonly string[];
  /** The requirements that apply to another of those the set is asked of: that they never do here leaves none without a use. */
  appliesElsewhere?: ReadonlySet<ElementId>;
  clausesOf: ReadonlyMap<ElementId, EncodedRow[]>;
  axiomUnits: readonly Unit[];
  axiomsRefused: readonly RefusedRelation[];
  axiomsRefusedReach: Prepared['axiomsRefusedReach'];
  axiomOutcome: CheckOutcome | null;
  axiomCore: readonly CoreMember[];
  model: Model;
  backend: Z3Backend;
  timeoutMs: number | undefined;
  withValues: boolean;
  /**
   * The requirement clauses the numeric surface reads FALSE at the model's own
   * values — asked once, and only where a refused clause of a set's own makes
   * it matter ({@link violatedOwn}).
   */
  violatedAtValues: () => ReadonlySet<ElementId>;
  /** The numeric surface's reading of every relation at the model's own values, by worklist row id. */
  checksAtValues: () => ReadonlyMap<ElementId, ConstraintCheck>;
  /** The features whose literal value the run released (`Prepared.released`), by qualified name. */
  released: ReadonlySet<string>;
  minimize: boolean;
  maxCore: number;
  /** The run's roll-up of what was sent: a group's own rolls into it ({@link judgeGroup}). */
  rollup: ClassRollup;
}

/**
 * A set's own refused guarantees the numeric surface reads false at the
 * model's values, under `--with-values` — and none in the default mode, whose
 * question is not about those values.
 *
 * Such a clause is no shape merely outside the fragment: `verify` refutes it
 * ("no flag forgives a violation"), so filing it here under the forgivable
 * code put `consistency --with-values --allow-inconclusive` at exit 0 where
 * `verify --allow-inconclusive` exits 1 on the same file.
 */
function violatedOwn(input: JudgeInput, own: readonly RefusedRelation[]): RefusedRelation[] {
  if (!input.withValues || own.length === 0) return [];
  const violated = input.violatedAtValues();
  return own.filter((r) => violated.has(r.id));
}

/** What a reader is told about {@link violatedOwn}. */
function violatedSentence(violated: readonly RefusedRelation[]): string {
  return (
    `${violated.map((r) => `\`${r.expression}\` (${r.qualifiedName})`).join(', ')} ` +
    `${violated.length === 1 ? 'is' : 'are'} false at the values this file states, on the check — a ` +
    'violation `verify` refutes, and no flag forgives one. '
  );
}

/**
 * Does the numeric surface read every requirement an UNSAT core names as
 * holding at the model's own values — each implication `assume ⇒ require`
 * true there, an assumption read false or the guarantee read true? Only then
 * do the two readings contradict one another; a core with no requirement in
 * it, or one the numeric surface reads otherwise or not at all, is a conflict
 * it does not dispute.
 */
function holdsAtValues(input: JudgeInput, labels: readonly string[], owners: ReadonlyMap<string, Unit>): boolean {
  const checks = input.checksAtValues();
  const reads = (row: EncodedRow): ConstraintCheck['result'] | undefined => checks.get(row.row.element.id)?.result;
  let requirements = 0;
  for (const label of labels) {
    const unit = owners.get(label);
    if (!unit || unit.kind !== 'guarantee') continue;
    requirements += 1;
    if (unit.premises.some((p) => reads(p) === 'violated')) continue;
    if (unit.premises.some((p) => reads(p) !== 'satisfied') || reads(unit.row) !== 'satisfied') return false;
  }
  return requirements > 0;
}

/**
 * The words every sentence in this command ends with: the mode, and the
 * reading.
 *
 * The two travel together because a verdict needs both to mean anything —
 * which values answered, and what a requirement was taken to say.
 */
function mode(withValues: boolean): string {
  return (
    (withValues
      ? 'at the model’s own values (`--with-values`)'
      : 'with every number the design states released, and the limits of the requirements as written') + `, ${READING}`
  );
}

/** The refused count, which the plan forbids printing "consistent" without. */
function refusedSentence(refused: readonly RefusedRelation[]): string {
  return refused.length === 0
    ? '0 relations refused'
    : `${refused.length} relation(s) refused by a gate and not asserted (${refused
        .map((r) => `${r.qualifiedName}: ${r.reason}`)
        .join('; ')})`;
}

/**
 * One requirement set, decided, and sorted into its constraint class.
 *
 * The judgement is {@link judgeGroupInner}'s, byte for byte; the group's statement is read from what its scripts
 * were over, and kept beside the group ({@link attachClasses}), so no report carries it before a step prints it.
 */
async function judgeGroup(run: ClassRollup, members: readonly Contract[], untold: ReadonlyMap<ElementId, string>, sets: readonly JudgeInput[], joint?: JudgeInput): Promise<ConsistencyGroup> {
  const rollup = new ClassRollup('consistency', run);
  const judged: { input: JudgeInput; group: ConsistencyGroup }[] = [];
  const named = sets.flatMap((x) => x.at ?? []);
  for (const input of sets) judged.push({ input, group: await judgeGroupInner({ ...input, rollup, others: named.filter((name) => input.at?.includes(name) !== true) }) });
  // A requirement applies nowhere where it applies to none of those it is asked of. Such a set is asked once more and not only told
  // otherwise: what else is in doubt of it, a clause that is not read, is looked at after that.
  const isVacuous = (g: ConsistencyGroup): boolean => g.code === 'verification/vacuous';
  const appliedIn = (its: typeof judged): Set<ElementId> => new Set(its.filter(({ group: g }) => g.outcome === 'consistent' || isVacuous(g)).flatMap(({ group: g }) => g.requirements.filter((r) => r.asserted > 0 && !g.unengageable.some((u) => u.id === r.id)).map((r) => r.id)));
  const applied = appliedIn(judged);
  const idle: string[] = [];
  for (const x of judged) {
    const { unengageable, checks } = x.group;
    if (!isVacuous(x.group) || !unengageable.every((u) => applied.has(u.id))) continue;
    const again = await judgeGroupInner({ ...x.input, rollup, others: named.filter((name) => x.input.at?.includes(name) !== true), appliesElsewhere: applied });
    x.group = { ...again, checks: again.checks + checks };
    idle.push(` ${unengageable.map((u) => `${u.shortId || u.qualifiedName} (assume ${u.assumptions.map((a) => `\`${a}\``).join(' and ')})`).join(', ')} never appl${unengageable.length === 1 ? 'ies' : 'y'} to ${whom(x.input)}, and to another it is asked of it does.`);
  }
  // What is asked in words alone, of others than the rest is asked of, is no part of the question, as it is none within one set.
  const asking = judged.filter((x) => x.group.noFormalClause < x.group.requirements.length);
  const asked = asking.length > 0 ? asking : judged;
  // Each part can meet what is asked of it, and a relation may join two of them: all of it is asked of one design as well.
  const whole = joint === undefined || asked.some((x) => x.group.outcome !== 'consistent') ? undefined : { input: joint, group: await judgeGroupInner({ ...joint, rollup, appliesElsewhere: appliedIn(judged.filter((x) => x.input.at === undefined)) }) };
  const joined = withUntold(sets.length === 1 && sets[0]!.at === undefined ? judged[0]!.group : together(asked, judged.filter((x) => !asked.includes(x)), members, untold, whole), members, untold, sets);
  const group = joined.outcome === 'consistent' && idle.length > 0 ? { ...joined, detail: `${joined.detail}.${idle.join('')}` } : joined;
  return attachClasses(
    group,
    rollup.statement({
      scope: 'group',
      basis: group.outcome === 'consistent' || group.outcome === 'inconsistent' ? 'solver' : 'none',
      z3: sets[0]!.backend.version,
    }),
  );
}

/**
 * `group` with the requirements of it that are in none of its `sets`: a `satisfy` names something they are not about, and it is not told who
 * is to meet them. One in words alone is named and counted with the others; one that states a relation leaves open what they can meet together.
 */
function withUntold(group: ConsistencyGroup, members: readonly Contract[], untold: ReadonlyMap<ElementId, string>, sets: readonly JudgeInput[]): ConsistencyGroup {
  const inOne = new Set(sets.flatMap((x) => x.contracts.map((c) => c.id)));
  const left = members.filter((c) => untold.has(c.id) && !inOne.has(c.id));
  if (left.length === 0) return group;
  const refused = left.map((c) => {
    const rows = new Map((sets[0]!.clausesOf.get(c.id) ?? []).map((e) => [e.row.element.id.split('@')[0]!, e]));
    return [...rows.values()].map((e): RefusedRelation => ({ ...refusalOf(e, c.qualifiedName), reason: 'unread-definition', detail: untold.get(c.id)! }));
  });
  const named = left.map((c, i): ConsistencyRequirement => ({ id: c.id, qualifiedName: c.qualifiedName, shortId: c.shortId, ...(c.declaredName !== undefined ? { declaredName: c.declaredName } : {}), asserted: 0, refused: refused[i]!.length }));
  const place = (id: ElementId): number => { const i = members.findIndex((c) => c.id === id); return i < 0 ? members.length : i; };
  const inWords = named.filter((r) => r.refused === 0).length;
  const all = { ...group, requirements: [...group.requirements, ...named].sort((a, b) => place(a.id) - place(b.id)), refused: [...group.refused, ...refused.flat()], noFormalClause: group.noFormalClause + inWords };
  const open = left.filter((_, i) => refused[i]!.length > 0).map((c) => untold.get(c.id)!);
  if (group.outcome !== 'consistent') return all;
  if (open.length === 0) return { ...all, detail: `${group.detail}. ${inWords}${group.noFormalClause > 0 ? ' more' : ''} requirement(s) state no relation at all and were not part of the question` };
  return { ...all, outcome: 'inconclusive', code: 'verification/not-evaluable', witnessConfirmed: false, detail: `${[...new Set(open)].join('; ')}, so the set has not been shown consistent. ${refusedSentence(all.refused)}` };
}

const whom = ({ at }: JudgeInput): string => (at === undefined ? 'any other' : listed(at.map((name) => `\`${name}\``)));

/**
 * One answer for the sets of a group, each asked of its own parts: that of the first that cannot be met, else of the first that is open.
 * `whole`: where each can be met, all that is asked of the named parts, in one design. `inWords`: the sets that state no relation, which are
 * named and counted alone.
 */
function together(judged: readonly { input: JudgeInput; group: ConsistencyGroup }[], inWords: readonly { group: ConsistencyGroup }[], members: readonly Contract[], untold: ReadonlyMap<ElementId, string>, whole?: { input: JudgeInput; group: ConsistencyGroup }): ConsistencyGroup {
  const answers = whole === undefined ? judged : [...judged.filter((x) => x.input.at === undefined), whole];
  const by = ['inconsistent', 'inconclusive', 'consistent'].map((outcome) => answers.find(({ group }) => group.outcome === outcome)).find((x) => x !== undefined)!;
  const all = [...judged, ...inWords].map(({ group }) => group);
  const requirements = new Map<ElementId, ConsistencyRequirement>();
  for (const r of all.flatMap((g) => g.requirements)) if ((requirements.get(r.id)?.asserted ?? -1) + (requirements.get(r.id)?.refused ?? 0) < r.asserted + r.refused) requirements.set(r.id, r);
  const place = (id: ElementId): number => { const i = members.findIndex((c) => c.id === id); return i < 0 ? members.length : i; };
  const shared = {
    requirements: [...requirements.values()].sort((a, b) => place(a.id) - place(b.id)),
    // One relation that is refused is one, however many it is asked of.
    refused: [...new Map(distinctRefusals(all.flatMap((g) => g.refused)).map((r) => [`${r.id.split('@')[0]} ${r.reason}`, r] as const).reverse()).values()].reverse(),
    noFormalClause: [...requirements.values()].filter((r) => r.asserted + r.refused === 0).length,
    unengageable: [...new Map(all.flatMap((g) => g.unengageable).map((u) => [u.id, u])).values()],
    checks: all.reduce((n, g) => n + g.checks, whole?.group.checks ?? 0),
  };
  const open = [...requirements.values()].flatMap((r) => untold.get(r.id) ?? []);
  // The design is all of these: what any other has, and each part that is asked by itself.
  const rest = by.group.outcome !== 'consistent' ? [] : answers.filter((x) => x !== by).map(({ input, group }) => ({ who: whom(input), own: group.witness.filter((w) => input.at?.some((name) => w.symbol.startsWith(`${name}::`)) === true) }));
  const known = new Set(by.group.witness.map((w) => w.symbol));
  const group = { ...by.group, ...shared, witness: [...by.group.witness, ...rest.flatMap(({ own }) => own.filter((w) => !known.has(w.symbol)))] };
  if (group.outcome !== 'consistent' || open.length === 0) {
    const who = group.outcome === 'consistent' ? `each asked of whom it is asked of (${judged.map(({ input, group: g }) => `${whom(input)}: ${g.requirements.map((r) => r.qualifiedName).join(', ')}`).join('; ')})` : `asked of ${whom(by.input)}${by === whole ? ' together' : ''}`;
    const told = new Set(judged.flatMap((x) => x.group.requirements.map((r) => r.id)));
    const alone = new Set(inWords.flatMap((x) => x.group.requirements.map((r) => r.id)).filter((id) => !told.has(id))).size;
    const words = group.outcome !== 'consistent' || alone === 0 ? '' : `. ${alone}${by.group.noFormalClause > 0 ? ' more' : ''} requirement(s) state no relation at all and were not part of the question`;
    return { ...group, detail: `${who}: ${group.detail}${rest.map(({ who: name, own }) => `. Of ${name}: witness ${witnessSentence(own)}`).join('')}${words}` };
  }
  return { ...group, outcome: 'inconclusive', code: 'verification/not-evaluable', witnessConfirmed: false, detail: `${[...new Set(open)].join('; ')}, so the set has not been shown consistent. ${refusedSentence(shared.refused)}` };
}

const listed = (names: readonly string[]): string => (names.length <= 4 ? names.join(', ') : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`);

async function judgeGroupInner(input: JudgeInput): Promise<ConsistencyGroup> {
  const {
    units: requirementUnits,
    refused,
    refusedRows,
    requirements,
    noFormalClause,
    conditional,
  } = censusOf(input.contracts, input.clausesOf);
  // The set's own refused clauses are context refused, whether or not a script gets as far as being sent.
  input.rollup.guard((r) => r.refuse(refusedRows.map((e) => refusedOfRow(input.model, e.row, e.refusal, e.layer))));

  const base = {
    subject: input.subject,
    requirements,
    core: [] as CoreMember[],
    minimized: false,
    coreLabel: coreLabelOf(false),
    unengageable: [] as UnengageableRequirement[],
    witness: [] as WitnessValue[],
    witnessConfirmed: false,
    refused,
    noFormalClause,
    fragment: 'qf-lra' as Fragment,
    logic: '',
    checks: 0,
  };

  // AN EMPTY CONJUNCTION IS SATISFIABLE AND SAYS NOTHING. A group whose
  // requirements state no relation this lane encodes is undecided, never
  // consistent — the same rule that stops `verify` exiting 0 over a model with
  // no obligations, one level up.
  if (requirementUnits.length === 0) {
    const violated = violatedOwn(input, refused);
    return {
      ...base,
      outcome: 'inconclusive',
      // THE CODE `verify` FILES THE SAME RELATIONS UNDER, by their reason. A
      // set whose relations are all shapes outside the fragment (`%`, °C
      // arithmetic, a string compare) is what `verify` calls `unsupported`,
      // and `--allow-inconclusive` may forgive it there and here alike. A
      // relation nobody can read — kilograms against metres, a name that
      // resolves to nothing, a value this tool does not read here — is a
      // defect `verify` files `not-evaluable`, and a set whose only relation is
      // one was forgiven here while `verify` refused to forgive it. And one the
      // numeric surface reads false at the values `--with-values` pins is a
      // violation `verify` refutes ({@link violatedOwn}).
      code:
        violated.length > 0 || refused.some((r) => !isOutsideTheFragment(r.reason))
          ? 'verification/not-evaluable'
          : 'verification/unsupported-construct',
      detail:
        `no requirement on this subject states a relation this lane encodes, so there is nothing ` +
        `to check: an empty requirement set is satisfiable and says nothing about the model. ` +
        (violated.length > 0 ? violatedSentence(violated) : '') +
        `${requirements.length} requirement(s), ${refusedSentence(refused)}`,
    };
  }

  // The axiom check, read here so every group reports it. A requirement set is
  // not what is wrong when the model's own facts collide.
  if (input.axiomOutcome !== null && input.axiomOutcome.status !== 'sat') {
    const status = input.axiomOutcome.status;
    return {
      ...base,
      outcome: 'inconclusive',
      // NO CHECK OF ITS OWN. The axiom check ran ONCE, for the whole run, and
      // the run counts it there; a group that short-circuits on it and also
      // reports it would make the published total read `N + 1` for one check.
      checks: 0,
      code:
        status === 'unsat'
          ? 'verification/inconsistent-axioms'
          : status === 'unknown'
            ? 'verification/timeout'
            : 'verification/not-evaluable',
      detail:
        status === 'unsat'
          ? 'the model’s own axiom set is unsatisfiable, so no question about its requirements can ' +
            'be answered from it: every set is inconsistent under a contradiction. core: ' +
            (input.axiomCore.length > 0
              ? coreSentence(input.axiomCore)
              : 'the solver named none') +
            `. ${refusedSentence(refused)}`
          : status === 'unknown'
            ? `the model’s own axiom set could not be shown satisfiable (${input.axiomOutcome.reason || 'unknown'} ` +
              `after ${input.axiomOutcome.timeoutMs} ms), and an answer over an axiom set nobody has ` +
              `checked is not an answer. ${refusedSentence(refused)}`
            : `the solver refused the axiom script this tool produced: ${input.axiomOutcome.reason}. ` +
              `That is a defect in this tool, not in the model. ${refusedSentence(refused)}`,
    };
  }

  const axioms = reachableAxioms(input.axiomUnits, requirementUnits);
  const units = [...axioms, ...requirementUnits];
  const script = scriptOf(units);
  sentOver(input.rollup, input.model, units, script);
  const outcome = await input.backend.check(script.text, {
    timeoutMs: input.timeoutMs,
    variables: script.symbols,
  });
  let checks = 1;

  const shape = {
    ...base,
    fragment: script.fragment,
    logic: script.logic,
  };

  if (outcome.status === 'unknown') {
    return {
      ...shape,
      outcome: 'inconclusive',
      checks,
      code: 'verification/timeout',
      detail:
        `unknown after ${outcome.timeoutMs} ms (${outcome.reason || 'no reason given'}) — the solver ` +
        `was asked whether these ${requirements.length} requirement(s) can hold together ${mode(input.withValues)} ` +
        `and did not answer, so nothing is claimed either way. ${refusedSentence(refused)}`,
    };
  }
  if (outcome.status === 'error') {
    return {
      ...shape,
      outcome: 'inconclusive',
      checks,
      code: 'verification/not-evaluable',
      detail:
        `the solver refused the script this tool produced: ${outcome.reason}. That is a defect in ` +
        `this tool, not in the model. ${refusedSentence(refused)}`,
    };
  }

  if (outcome.status === 'unsat') {
    let core = coreMembersOf(outcome.core, script.owners, script.types);
    // AN INCONSISTENCY IS ONLY EVER PRINTED WITH A NAMED SUBSET — the charter
    // of this file. A core this tool cannot map back to the relations that
    // produced it names nothing, and `{}` is not a subset a reader can act on,
    // so the answer is that the run failed rather than that the model did. The
    // axiom branch above says the same thing the same way.
    if (core.length === 0) {
      return {
        ...shape,
        outcome: 'inconclusive',
        checks,
        code: 'verification/not-evaluable',
        detail:
          `the solver answered unsat over these ${requirements.length} requirement(s) and named no ` +
          `subset this tool could map back to the model, so there is nothing to show a reader: an ` +
          `inconsistency without a named conflicting subset is not reported as one. That is a defect ` +
          `in this tool, not in the model. ${refusedSentence(refused)}`,
      };
    }
    // A CONFLICT AT THE MODEL'S VALUES THAT THE VALIDATION SURFACE READS AS
    // HOLDING THERE is no conflict this tool can stand behind. Both readings
    // decide ties by the decimals written, so where they disagree one of them
    // read something the other did not — and `inconsistent`, exit 1, beside a
    // Problems panel where every requirement in the conflict holds would be a
    // verdict the tool's own other reading contradicts. Undecided, with both.
    if (input.withValues && holdsAtValues(input, outcome.core, script.owners)) {
      return {
        ...shape,
        outcome: 'inconclusive',
        checks,
        code: 'verification/not-evaluable',
        detail:
          `the solver finds no point at the model's own values satisfying all ${requirements.length} ` +
          `requirement(s) (core {${coreSentence(core)}}), but the check reads every requirement in that ` +
          'core as holding at those very values — the two readings disagree, so neither is published. ' +
          refusedSentence(refused),
      };
    }
    let minimized = false;
    if (input.minimize && core.length > 0) {
      const reduced = await minimizeCore(input, script.owners, core);
      checks += reduced.checks;
      core = reduced.core;
      minimized = reduced.complete;
    }
    return {
      ...shape,
      outcome: 'inconsistent',
      checks,
      code: 'verification/inconsistent-requirements',
      core,
      minimized,
      coreLabel: coreLabelOf(minimized),
      detail:
        `no design point satisfies all ${requirements.length} requirement(s) on this subject ` +
        `${mode(input.withValues)}: ${coreLabelOf(minimized)} is {${coreSentence(core)}}` +
        (input.minimize && !minimized
          ? ` — the deletion loop did not run to completion, so the subset is not claimed minimal ` +
            `(budget --max-core ${input.maxCore}, core ${core.length})`
          : '') +
        `. ${refusedSentence(refused)}`,
    };
  }

  // SAT — a design point. It is re-read through this tool's own evaluator
  // before it is printed, exactly as the SMT engine re-reads a counterexample.
  const confirmation = confirmWitness(requirementUnits, rereadPoint(outcome));
  if (!confirmation.ok) {
    return {
      ...shape,
      outcome: 'inconclusive',
      checks,
      code: 'verification/not-evaluable',
      witness: outcome.witness,
      detail:
        `a design point was found and this tool’s own evaluator would not confirm it: ` +
        `${confirmation.why}. A satisfying point this tool cannot reproduce is not evidence that ` +
        `the requirement set can be met. ${refusedSentence(refused)}`,
    };
  }
  // THE SECOND QUESTION THE IMPLICATION READING OBLIGES (module header): a set
  // of implications is satisfiable by falsifying every antecedent, so each
  // conditional requirement is asked whether it can be ENGAGED at a point this
  // set admits. Unconditional requirements are not asked — their antecedent is
  // empty and the main check already engaged them.
  const engagement = await checkEngagement(input, axioms, requirementUnits, conditional);
  checks += engagement.checks;

  // A SET SATISFIABLE ONLY BY NEVER ENGAGING ONE OF ITS REQUIREMENTS IS NOT A
  // GREEN ANSWER. It is a vacuity, and §2's rule for this lane is that vacuity
  // is inconclusive always and no flag launders it — the same rule `verify`
  // applies to an obligation discharged by an antecedent nothing satisfies, and
  // the reason the two commands cannot disagree here. The set IS satisfiable
  // and the witness says so; what is undecided is whether the requirements mean
  // anything at that point.
  const nowhere = engagement.unengageable.filter((u) => input.appliesElsewhere?.has(u.id) !== true);
  if (nowhere.length > 0) {
    return {
      ...shape,
      outcome: 'inconclusive',
      checks,
      code: 'verification/vacuous',
      unengageable: nowhere,
      witness: outcome.witness,
      witnessConfirmed: true,
      detail:
        `these ${requirements.length} requirement(s) are satisfiable ${mode(input.withValues)} — ` +
        `witness ${witnessSentence(outcome.witness)} (stored magnitudes), re-read in process — but ` +
        `${nowhere.length} of them appl${nowhere.length === 1 ? 'ies' : 'y'} ` +
        `at NO point this set admits: ${nowhere
          .map((u) => `${u.shortId || u.qualifiedName} (assume ${u.assumptions.map((a) => `\`${a}\``).join(' and ')})`)
          .join(', ')}. A set that holds only because a requirement in it never applies has not been ` +
        `shown consistent, so nothing is claimed. ${refusedSentence(refused)}`,
    };
  }

  if (engagement.unanswered !== undefined) {
    const { contract, outcome: open } = engagement.unanswered;
    return {
      ...shape,
      outcome: 'inconclusive',
      checks,
      code: open.status === 'unknown' ? 'verification/timeout' : 'verification/not-evaluable',
      witness: outcome.witness,
      witnessConfirmed: true,
      detail:
        `these ${requirements.length} requirement(s) are satisfiable ${mode(input.withValues)}, but whether ` +
        `${contract.shortId || contract.qualifiedName} ever applies was not answered (${open.reason || open.status}` +
        `${open.status === 'unknown' ? ` after ${open.timeoutMs} ms` : ''}). A set that holds only because a requirement in it never ` +
        `applies is not consistent, so nothing is claimed. ${refusedSentence(refused)}`,
    };
  }

  // A SATISFYING POINT FOUND WITHOUT A RELATION THE SET REACHES IS NOT ONE.
  // UNSAT survives a dropped relation; SAT does not (module header): a
  // relation nothing asserted may exclude the very point found. `p.g <= 1.0`
  // over P's `g = x % 4.0` (3 at x = 7) was called consistent with witness g
  // = 0, and `p.g >= 5.0` — which NO x satisfies — consistent with g = 5. So
  // where such a relation is one of this set's own clauses (a clause a gate
  // refused, or one stood down with the `assume` it was conditioned on), or an
  // axiom that reaches what the set's assertions read ({@link refusalReaches},
  // by feature and by symbol), the set is undecided. `inconsistent` found
  // without it stands.
  //
  // WHICH CODE is `verify`'s answer for the same relations. A set whose only
  // such relations are its OWN, and every one a shape outside the fragment
  // this lane encodes, is what `verify` files `unsupported` and
  // `--allow-inconclusive` may forgive. A relation of the CONTEXT it reaches
  // is what `verify` files a counterexample `witness-unconfirmed` over, and a
  // defect (a dimension clash, an unresolved name, a value this tool does not
  // read here) is `not-evaluable` there: neither is forgiven here either.
  const reach = refusedReach(input, units, refused);
  input.rollup.guard((r) => r.refuse(reach.contextRows.map((a) => refusedOfRow(input.model, a, a.refusal ?? { reason: 'unparseable', detail: '' }))));
  if (reach.own.length + reach.context.length > 0) {
    const left = [...reach.own, ...reach.context];
    const violated = violatedOwn(input, reach.own);
    const forgivable =
      violated.length === 0 && reach.context.length === 0 && reach.own.every((r) => isOutsideTheFragment(r.reason));
    const unread = left.some((r) => r.reason === 'unread-definition' || r.reason === 'unread-binding');
    return {
      ...shape,
      outcome: 'inconclusive',
      checks,
      code: forgivable ? 'verification/unsupported-construct' : 'verification/not-evaluable',
      unengageable: nowhere,
      witness: outcome.witness,
      detail:
        `these ${requirements.length} requirement(s) are satisfiable ${mode(input.withValues)} — but only ` +
        `without ${left.length} relation(s) they reach that nothing asserted (` +
        left.map((r) => `${r.qualifiedName}: ${r.reason}`).join('; ') +
        `), and such a relation may exclude that very point, so the set has not been shown consistent. ` +
        (forgivable
          ? 'Each is a relation of the set itself outside the fragment this lane encodes, which ' +
            '`--allow-inconclusive` may forgive. '
          : violated.length > 0
            ? violatedSentence(violated)
            : unread
            ? 'The value exists in the model, so `--allow-inconclusive` does not forgive it. '
            : '`--allow-inconclusive` does not forgive it. ') +
        refusedSentence(refused) +
        (noFormalClause > 0 ? `, ${noFormalClause} requirement(s) state no relation at all` : ''),
    };
  }

  const witness = outcome.witness.filter((w) => input.others?.some((name) => w.symbol.startsWith(`${name}::`)) !== true);
  // One about a thing it names is asked of that one, and the others of any: the point found has two of them, each with its own numbers.
  const named = input.at !== undefined ? [] : requirements.filter((r) => r.asserted > 0 && aboutOneNamed(input.model, r.id));
  if (named.length > 0 && requirements.some((r) => r.asserted > 0 && !named.includes(r)))
    return {
      ...shape,
      outcome: 'inconclusive',
      checks,
      code: 'verification/not-evaluable',
      unengageable: nowhere,
      witness: outcome.witness,
      detail:
        `these ${requirements.length} requirement(s) are satisfiable ${mode(input.withValues)} — but ${named.map((r) => r.qualifiedName).join(', ')} ` +
        `is about a thing its subject names, and the others are about any on this subject: what they ask together of that one was not ` +
        `asked, so the set has not been shown consistent. ${refusedSentence(refused)}`,
    };

  return {
    ...shape,
    outcome: 'consistent',
    checks,
    code: null,
    unengageable: nowhere,
    witness,
    witnessConfirmed: true,
    detail:
      `${requirements.length} requirement(s) can hold together ${mode(input.withValues)}: ` +
      `${fragmentWord(script.fragment)}, witness ${witnessSentence(witness)} (stored magnitudes), ` +
      `re-read in process. ${refusedSentence(refused)}` +
      // The prose-only count travels with the word "consistent" for the same
      // reason the refused count does: it is how many of the N above this run
      // never encoded at all, and "3 requirement(s) can hold together … 0
      // relations refused" over a set where two of the three state nothing
      // formally is a figure that reads as a checked set.
      (noFormalClause > 0
        ? `, ${noFormalClause} requirement(s) state no relation at all and were not part of the question`
        : '') +
      `. This tool derives no domain axiom from a ` +
      `quantity kind, so the point is one the model’s own axioms admit and not necessarily one a ` +
      `physical design could take`,
  };
}

/**
 * The relations nothing asserted that a requirement set reaches: `own`, every
 * refusal of its clauses — a clause a gate refused, and one stood down with the
 * `assume` it was conditioned on — and `context`, every refused axiom that
 * reaches what the set's assertions read, its own and the axioms it reaches,
 * premises included ({@link refusalReaches}: by feature as well as by symbol,
 * since a refused row over a value this tool does not read here reads it by a
 * symbol of its own, and an axiom with no readable variable at all reaches
 * everything — a feature value's own feature excepted, {@link reachOfRow}).
 */
function refusedReach(
  input: JudgeInput,
  units: readonly Unit[],
  refused: readonly RefusedRelation[],
): { own: RefusedRelation[]; context: RefusedRelation[]; contextRows: EncodedRow[] } {
  const own = [...refused];
  if (input.axiomsRefusedReach.length === 0) return { own, context: [], contextRows: [] };
  const rows = units.flatMap((u) => rowsOf(u));
  const reached = reachedBy(rows.map((r) => ({ vars: r.row.vars, symbols: [...r.vars.map((v) => v.qualifiedName), ...(r.encoded?.reads ?? [])] })));
  // And an asserted relation a gate refused that the check reads violated at the model's own values, none of them
  // released, wherever it reaches: the model contradicts itself there, and no point satisfies the set with it (`mode ==
  // "manual"` over `mode = "auto"`, a conjunct of `x == 2.0 and …` beside `s.x <= 3.0`, was called consistent under
  // `--with-values`). A conjunct of an asserted conjunction is its clause's row ({@link conjunctAxiomOf}).
  const inReach = input.axiomsRefusedReach.filter(
    (a) =>
      (refusalReaches(a.reach, reached) && !(input.isOfCertain === true && rows.every((r) => isOfOneThing(a.row.row, r.row, reached.symbols)))) ||
      (a.row.row.source === 'assert' &&
        !a.clauseVars.some((v) => input.released.has(v)) &&
        input.checksAtValues().get(clauseRowIdOf(input.model, a.row.row.element.id))?.result ===
          'violated'),
  );
  return { own, context: inReach.map((a) => a.relation), contextRows: inReach.map((a) => a.row) };
}

/**
 * Can each conditional requirement be ENGAGED at a point the whole set admits?
 *
 * `⋀ (Aⱼ ⇒ Gⱼ) ∧ Aᵢ`, once per requirement that carries assumptions. This is
 * the price of the implication reading, paid rather than hidden: without it a
 * requirement set whose antecedents contradict the model's own facts would be
 * called consistent precisely because nothing can ever engage it. Mutually
 * exclusive modes pass — each mode is engaged at its own point, which is the
 * whole reason the conjunction reading is not the one asked.
 *
 * Only an `unsat` — the requirement demonstrably applies nowhere — is named. An
 * UNKNOWN or a refused script is no answer, and the first of them is given back
 * as `unanswered`: whether that requirement applies anywhere is then not known.
 * The cost is bounded by the number of conditional requirements, which is zero
 * on the ordinary unconditional set.
 */
async function checkEngagement(
  input: JudgeInput,
  axioms: readonly Unit[],
  requirementUnits: readonly Unit[],
  conditional: ReadonlyArray<{ contract: Contract; premises: EncodedRow[] }>,
): Promise<{ unengageable: UnengageableRequirement[]; engaged: Unit[]; checks: number; unanswered?: { contract: Contract; outcome: CheckOutcome } }> {
  const unengageable: UnengageableRequirement[] = [];
  const engagedUnits: Unit[] = [];
  let unanswered: { contract: Contract; outcome: CheckOutcome } | undefined;
  let checks = 0;
  // Of each it is asked of by itself: it applies if it applies to one, and of two parts there may be no point where it does to both.
  const of = new Map<ElementId, { contract: Contract; premises: EncodedRow[] }[]>();
  for (const c of conditional) of.set(c.contract.id, [...(of.get(c.contract.id) ?? []), c]);
  for (const places of of.values()) {
    const { contract } = places[0]!;
    const tried: Unit[] = [];
    let open: CheckOutcome | undefined;
    let applies = false;
    for (const { premises } of places) {
      // The antecedent, asserted on its own as a fact of this trial: `A ∧ ⋀(A⇒G)`.
      const engaged = premises.map((p) => unitOf(p, 'guarantee', contract, []));
      const trial = scriptOf([...axioms, ...requirementUnits, ...engaged]);
      sentOver(input.rollup, input.model, [...axioms, ...requirementUnits, ...engaged], trial);
      const outcome = await input.backend.check(trial.text, { timeoutMs: input.timeoutMs });
      checks += 1;
      applies = outcome.status === 'sat';
      if (applies) break;
      if (outcome.status !== 'unsat') open ??= outcome;
      tried.push(...engaged);
    }
    if (applies) continue;
    if (open !== undefined) {
      unanswered ??= { contract, outcome: open };
      continue;
    }
    engagedUnits.push(...tried);
    unengageable.push({
      id: contract.id,
      qualifiedName: contract.qualifiedName,
      shortId: contract.shortId,
      assumptions: [...new Set(places.flatMap(({ premises }) => premises.map((p) => p.row.expression)))],
    });
  }
  return { unengageable, engaged: engagedUnits, checks, ...(unanswered && { unanswered }) };
}

/** `a conflicting subset`, and the one phrase that may say more. */
function coreLabelOf(minimized: boolean): string {
  return minimized ? 'a minimal conflicting subset' : 'a conflicting subset';
}

/**
 * The core, in an order this tool chose rather than the one z3 built it in.
 *
 * A core is a SET and z3's ordering of it carries no meaning, but the sentence
 * is read by people and pinned by tests — the same reason `coreSentence` in
 * {@link ./engines/smt} sorts. Each member is named the two ways the plan
 * requires: by the reader's name for the requirement, and by the qualified name
 * of the relation itself.
 */
function coreSentence(core: readonly CoreMember[]): string {
  const rendered = core.map((m) =>
    m.requirement
      ? `${m.requirement.shortId || m.requirement.qualifiedName}::${short(m.qualifiedName)}`
      : m.qualifiedName,
  );
  // TWO MEMBERS THAT RENDER THE SAME NAME NAME NOTHING. An anonymous clause has
  // no name of its own — most of the corpus is written that way — so a
  // requirement with two of them would print
  // `{R-1::«ConstraintUsage», R-1::«ConstraintUsage»}` and leave a reader with
  // a subset they cannot look up, in the one sentence §3.5 requires be a named
  // subset. Where the name repeats, the relation itself is what separates them.
  const count = new Map<string, number>();
  for (const name of rendered) count.set(name, (count.get(name) ?? 0) + 1);
  return rendered
    .map((name, i) =>
      (count.get(name) ?? 0) > 1 && core[i].expression
        ? `${name} \`${core[i].expression}\``
        : name,
    )
    .sort()
    .join(', ');
}

/** The last segment of a qualified name — the clause, without its owner again. */
function short(qualifiedName: string): string {
  const parts = qualifiedName.split('::');
  return parts[parts.length - 1] || qualifiedName;
}

/** Map z3's labels back to the relations that produced them — and a `type:` label to the floor it asserts. */
function coreMembersOf(
  labels: readonly string[],
  owners: ReadonlyMap<string, Unit>,
  types: ReadonlyMap<string, TypeMember>,
): CoreMember[] {
  const out: CoreMember[] = [];
  const seen = new Set<ElementId>();
  for (const label of labels) {
    const floor = types.get(label);
    if (floor !== undefined) {
      // A TYPE FLOOR IS IN THE CORE OR IT IS NOT; it is never one of several for one feature, and it is not
      // removable (a floor is not an assertion the model could do without — see `minimizeCore`).
      if (seen.has(floor.id)) continue;
      seen.add(floor.id);
      out.push({
        label,
        id: floor.id,
        qualifiedName: floor.qualifiedName,
        expression: floor.expression,
        kind: 'type',
        assumptions: [],
        requirement: null,
      });
      continue;
    }
    const unit = owners.get(label);
    if (!unit) continue;
    // One member per RELATION, not per assertion: a relation whose encoding
    // added a `≠ 0` guard contributes two labels, and a core naming it twice
    // would read as two colliding facts where the model states one.
    if (seen.has(unit.row.row.element.id)) continue;
    seen.add(unit.row.row.element.id);
    out.push({
      label,
      id: unit.row.row.element.id,
      qualifiedName: unit.row.row.element.qualifiedName,
      expression: unit.row.row.expression,
      kind: unit.kind,
      assumptions: unit.premises.map((p) => p.row.expression),
      requirement: unit.contract
        ? {
            id: unit.contract.id,
            qualifiedName: unit.contract.qualifiedName,
            shortId: unit.contract.shortId,
          }
        : null,
    });
  }
  return out;
}

/**
 * Reduce a core by deletion, one member at a time.
 *
 * THE ONLY THING THAT EARNS THE WORD "MINIMAL". The working set is the CORE
 * ITSELF and nothing else — an unsat core is by definition a subset of the
 * assertions that is unsatisfiable on its own, so that is the set a deletion
 * loop has to shrink. Testing each candidate against the whole script instead
 * is a defect that looks like a working algorithm: whenever the script carries
 * an assertion the core does NOT — a reachable axiom, or under `--with-values`
 * the pinned value of the very feature the core is about — that assertion keeps
 * every trial unsatisfiable, so the loop deletes a member the rest does not
 * contradict without and returns a SATISFIABLE singleton labelled MINIMAL. It
 * was found by running the command and it is regression-tested at
 * `--minimize --with-values` over `consistency-conflict.sysml`, which is the
 * shape that reproduces it; the two modes are not interchangeable here, because
 * with the values released the core and the script coincide and the defect is
 * invisible.
 *
 * Each member is removed and the rest re-checked: still unsat and the member
 * was not needed, so it stays out; satisfiable without it and it is
 * load-bearing, so it goes back. The loop is COMPLETE only when every member
 * was tried and every check answered — a timeout or a refused script leaves
 * `complete: false`, and the caller then prints "a conflicting subset" exactly
 * as it would have without the flag.
 *
 * The budget is a member count rather than a wall clock, because that is what
 * the cost is: one check per member (§6). A core larger than the budget is
 * returned untouched, which is the honest answer — "we did not try" — rather
 * than a partially reduced set that would be neither the core nor minimal.
 */
async function minimizeCore(
  input: JudgeInput,
  owners: ReadonlyMap<string, Unit>,
  core: readonly CoreMember[],
): Promise<{ core: CoreMember[]; complete: boolean; checks: number }> {
  if (core.length > input.maxCore) {
    return { core: [...core], complete: false, checks: 0 };
  }
  const units: Unit[] = [];
  for (const member of core) {
    // A FLOOR IS NOT REMOVABLE: it is an axiom of the type, not a relation the model could state differently, so
    // deleting it to test minimality would change the question rather than shrink the set. It stays (as
    // `remaining()` keeps every member no unit owns).
    if (member.kind === 'type') continue;
    const unit = owners.get(member.label);
    // A label with no owner is this tool failing to recognise its own script.
    // The core stands — z3 answered unsat over it — but nothing may be reduced
    // on the strength of a member nobody can find.
    if (!unit) return { core: [...core], complete: false, checks: 0 };
    if (!units.includes(unit)) units.push(unit);
  }
  let working = units;
  let checks = 0;
  const remaining = (): CoreMember[] => {
    const kept = new Set(working);
    return core.filter((m) => {
      const unit = owners.get(m.label);
      return unit === undefined || kept.has(unit);
    });
  };
  for (const unit of units) {
    if (!working.includes(unit)) continue;
    const trial = working.filter((u) => u !== unit);
    const trialScript = scriptOf(trial);
    sentOver(input.rollup, input.model, trial, trialScript);
    const outcome = await input.backend.check(trialScript.text, { timeoutMs: input.timeoutMs });
    checks += 1;
    if (outcome.status === 'unsat') {
      working = trial;
      continue;
    }
    if (outcome.status !== 'sat') {
      // The solver did not answer. What remains is a genuine conflicting
      // subset — every deletion so far was made on an unsat — but it is not
      // MINIMAL, and saying so is the whole point of the flag.
      return { core: remaining(), complete: false, checks };
    }
  }
  return { core: remaining(), complete: true, checks };
}

/* ─────────────────────── the witness re-evaluation gate ──────────────────── */

/**
 * Substitute the design point back through this tool's own evaluator.
 *
 * SCOPED TO THE REQUIREMENT RELATIONS, deliberately, and the limit is worth
 * stating rather than hiding. The claim being made is about the requirement
 * set, so the requirements are what must be re-read as true at the point the
 * solver chose; that is what catches an encoding built wrong — a flipped
 * comparison, a mis-scaled factor, a numeral that is not the number this tool
 * holds. They are re-read over z3's exact rationals and the decimals written
 * (`rereadRelation` of ./exact): read in binary64, `p.f + 0.2 == 0.3` at the
 * point `f = 1/10` was false, and a satisfiable set inconclusive. The
 * structural axioms are NOT re-read: a derived feature's defining equation
 * may involve an operation exact arithmetic does not follow, and it would
 * report an encoder defect for a rounding difference. What that costs is
 * stated in the report — the point is one the axioms ADMIT — and the direction
 * of the remaining risk is the safe one, since an axiom this gate cannot check
 * can only make the set harder to satisfy.
 *
 * THE POINT IS z3's MODEL COMPLETED ({@link rereadPoint}), not the witness
 * printed beside the verdict: a constant no assertion turns on is left out of
 * z3's model, and which ones are depends on what else ran in the process. A
 * symbol the point still has no value for is an unread relation, and an
 * unread relation is NOT a confirmation: it comes back as a failure, because
 * "the point could not be checked" and "the point checks out" must not be the
 * same answer.
 */
function confirmWitness(
  units: readonly Unit[],
  values: PointValues,
): { ok: true } | { ok: false; why: string } {
  /** One row re-read at the point, or the reason it could not be. */
  const reread = (row: EncodedRow): boolean | string => {
    const node = row.row.node;
    if (node === null) return `\`${row.row.expression}\` has no readable body`;
    const out = rereadRelation(node, row.vars, values);
    if (!('value' in out)) {
      return out.tie
        ? `\`${row.row.expression}\` cannot be decided at the point the solver chose: ${tieSentence(out.tie)}`
        : `\`${row.row.expression}\` could not be re-read at the point the solver chose`;
    }
    if (typeof out.value !== 'boolean') {
      return `this tool’s own evaluator makes \`${row.row.expression}\` ${String(out.value)} at the point the solver chose, not a truth value`;
    }
    return out.value;
  };
  for (const unit of units) {
    if (unit.row.row.node === null) continue;
    // WHAT IS RE-READ IS THE IMPLICATION, because that is what was asserted. A
    // conditional requirement whose antecedent is FALSE at the solver's point
    // is satisfied, and re-reading only its guarantee would report an encoder
    // defect for a requirement that simply does not apply there.
    let engaged = true;
    for (const premise of unit.premises) {
      const p = reread(premise);
      if (typeof p === 'string') return { ok: false, why: p };
      if (!p) {
        engaged = false;
        break;
      }
    }
    if (!engaged) continue;
    const g = reread(unit.row);
    if (typeof g === 'string') return { ok: false, why: g };
    if (!g) {
      return {
        ok: false,
        why: `this tool’s own evaluator makes \`${unit.row.row.expression}\` false at the point the solver chose, not true`,
      };
    }
  }
  return { ok: true };
}

/**
 * The plan's two-word fragment vocabulary, spelled the way a verdict line
 * spells it.
 *
 * The FRAGMENT is free-relative — `a * b` with `b` pinned by an axiom is linear
 * reasoning — and the `set-logic` line is computed from the bytes, so the two
 * legitimately differ: under `--with-values` this reads `QF_LRA` over a script
 * whose header says `QF_NRA`. Both are published on the group, and this is the
 * one a reader is shown.
 */
function fragmentWord(fragment: Fragment): string {
  return fragment.replace('-', '_').toUpperCase();
}

/**
 * The design point, in the magnitudes the file stores.
 *
 * THE NUMBER, NOT z3's TERM. The solver answers in exact rationals and prints
 * them as `(/ 37.0 2.0)`; this tool already computes the decimal it means
 * ({@link WitnessValue.value}, the same number the re-evaluation gate reads),
 * and §3.5's own verdict vocabulary is `witness mtow = 18.5 kg`. The exact term
 * stays on the payload for a reader who needs it — a decimal is a rounding of
 * the rational and the JSON says both — but the sentence a person reads is the
 * number.
 */
function witnessSentence(witness: readonly WitnessValue[]): string {
  if (witness.length === 0) return '(no symbol was assigned)';
  return witness.map((w) => `${w.symbol} = ${witnessNumber(w)}`).join(', ');
}

/** One witness value as a reader reads it, falling back to the exact term. */
export function witnessNumber(w: WitnessValue): string {
  if (typeof w.value === 'boolean') return String(w.value);
  if (typeof w.value === 'number' && Number.isFinite(w.value)) return String(w.value);
  return w.term;
}
