/**
 * The SMT engine: the only thing in this repository that may print `proved`.
 *
 * THE CHARTER OF THIS FILE, IN ONE LINE: **`proved` means the negation was
 * UNSAT under a SATISFIABLE axiom set, non-vacuously, over a two-sided
 * domain — and nothing else does.** Every branch below exists to keep one of
 * the ways that sentence can be false from reaching a reader as a pass:
 *
 *  - **(0) The axiom set is checked ONCE PER RUN.** A proof from a
 *    contradiction is void, and an inconsistent axiom set makes every negation
 *    unsat: without this step the tool would print "proved" for every
 *    obligation in a model that contradicts itself, which is the loudest way a
 *    verification lane can be silently wrong. If `check(A)` is unsat, every
 *    obligation is `inconclusive: axioms inconsistent`, and the UNSAT CORE is
 *    printed so the reader can see which facts collide.
 *  - **(1) `check(A ∧ P ∧ ¬G)`.** UNSAT ⇒ the obligation holds for every
 *    assignment the axioms and premises admit. SAT ⇒ a counterexample.
 *  - **(2) `check(A ∧ P)`.** UNSAT ⇒ the premises cannot all hold, so the
 *    UNSAT in (1) was free — `vacuous`, never a pass. Run for every proof, so
 *    "proved" always stands on a satisfiable-assumptions witness.
 *  - **(3) `check(¬G)` alone.** UNSAT ⇒ the goal is a tautology: still proved,
 *    and FLAGGED, because `x == x` is not evidence about a design.
 *
 *  - **A FREED FEATURE MUST BE TWO-SIDED, and this is BLOCKING.** The tool
 *    derives nothing from ISQ typing: it does not know that a power is
 *    non-negative. On the shipped example, `--free uav.cruisePower` with only
 *    an upper premise lets z3 answer sat with `cruisePower = -1 W` and
 *    `endurance = -1 843 200 s`, and the in-process re-evaluation gate below
 *    *confirms that arithmetic* — so the tool would print a fabricated
 *    counterexample against a requirement nothing is wrong with. A freed
 *    feature the context does not confine on BOTH sides is
 *    `verification/free-variable-unbounded` ⇒ inconclusive, never `refuted`.
 *    Freeing a feature is a two-sided act.
 *  - **Every SAT witness is re-evaluated in process before it is printed.** A
 *    witness the tool's own evaluator does not agree refutes the relation is
 *    reported as `inconclusive: witness not confirmed`, never as a violation:
 *    that is what catches an encoder defect in the direction that matters. With
 *    `--free none` the witness must also be a `violated` reading on the NUMERIC
 *    SURFACE (`checkConstraints`) — an independent surface, and the one the
 *    differential gate of §5 compares against.
 *  - **A refutation needs the WHOLE context.** A counterexample found while an
 *    axiom or a premise was refused by the gates may be excluded by the very
 *    relation that was dropped, so it is reported as undecided with the refused
 *    relation named. A PROOF under a partial context is sound in the other
 *    direction — fewer facts make UNSAT harder, never easier — and is kept.
 *
 * WHAT THE SYMBOLS MEAN. One variable per feature, named by its QUALIFIED NAME
 * (element ids are fresh per load), declared in the magnitude the file STORES,
 * and read through whatever scale ITS OWN relation was granted
 * ({@link Obligation.scaled}). That is the encoder's contract and it is why
 * this engine never scales a relation the gates left verbatim: `range = 5.0
 * [km]` against a bare `<= 10.0` is read in kilometres by the numeric surface,
 * and an engine that read it as `5000 <= 10` would refute a satisfied
 * constraint with total confidence.
 *
 * Everything here is a pure function of the model, the worklist and the
 * backend. The backend is passed IN rather than loaded: this module must not
 * decide whether a solver exists — {@link ../../api/verification} does, once,
 * and an absent solver is `verification/tool-absent`, never a fallback.
 */

import { refSegments, type ElementId, type Model } from '@core/index';
import { resolveFullName } from '../bind';
import { hasStatedValue, isAbout, overEndsOf, readsContradictedDefinition, sharedDefinitions, statementAbout, subsettingUnread, type UnreadStatement } from '../defining-equation';
import { isFeatureMetaclass } from '../metaclasses';
import {
  checkConstraints,
  checksByRow,
  definedFeatureOf,
  evaluateFeatureValue,
  featureIdsFor,
  type ConstraintCheck,
} from '../evaluate-model';
import { unreadCall } from '../calculation-calls';
import { scopesOf } from '../constraint-generals';
import { affineRational, rereadRelation, tieSentence, type PointValues } from '../exact';
import {
  axiomCheckOf,
  checksOfRows,
  axiomsOf,
  clauseRowIdOf,
  reachOfRow,
  reachWhereAsked,
  whatIsRead,
  type Reads,
  rowElement,
  reachedBy,
  refusalReaches,
  isOfOneThing,
  type Obligation,
  type RefusalReach,
} from '../obligations';
import { type ContractVariable, type Refusal, type VarSort } from '../contracts';
import { idScopeFor, mergeMaps } from '../relations';
import { effectiveNameOf, effectiveQualifiedName, generalizationsOf } from '../inheritance';
import { atTheStartSentence, onlyAtTheStart } from '../mc/outside';
import { waysRead } from '../read-paths';
import { dimToString } from '../units';
import { evaluateConstraintQuantityDetailed, sidesText, type DerivationMemo } from '../units-eval';
import {
  encodeRelation,
  encodeScript,
  encodeVariables,
  exactNumeral,
  notTerm,
  symbolOf,
  type EncodeVariable,
  type EncodedRelation,
  type ScriptAssertion,
  type SideCondition,
} from '../smt/encode';
import { rereadPoint, type CheckOutcome, type WitnessValue, type Z3Backend } from '../smt/z3-bridge';
import {
  basisOf,
  classifyRow,
  goalOf,
  isNonlinearShape,
  pinnedSymbolsOf,
  rollUp,
  scriptClassOf,
  unclassified,
  type ClassStatement,
  type RowClass,
} from '../smt/classes';
import { whyLeftOpen } from '../value-flows';
import {
  isOutsideTheFragment,
  modelBindings,
  readPremise,
  refusalHead,
  refusalTail,
  unreadOutcome,
  type PremiseReading,
  type ValueBinding,
} from './literal';

/**
 * How far a freed feature may range before this engine declines to call it
 * bounded, in the magnitude the file stores.
 *
 * The rule §3.4 states is "unbounded below/above". Unboundedness is not a
 * question a quantifier-free check answers, so what is actually asked is
 * CONFINEMENT: `A ∧ P ∧ x > B` and `A ∧ P ∧ x < -B` must both be UNSAT. Either
 * one satisfiable and the freed feature is reported unbounded on that side.
 *
 * The failure direction is the safe one. A model that really does confine a
 * freed feature to ±10¹² is reported as unbounded and comes back
 * INCONCLUSIVE — the tool declines to distinguish "very large" from "without
 * limit", and says so with the figure — where the opposite error would print a
 * counterexample from a region the author never admitted. The bound is printed
 * on every row it decides, because a bound that is not printed is not a bound.
 */
export const FREE_DOMAIN_BOUND = 1e12;

/** What a proof says of a goal that is one on its own. */
export const TAUTOLOGY_SAID = '. TAUTOLOGY: the goal is unsat when negated on its own, so it is true of every model and says nothing about this one';

/**
 * The sentence that has to stand beside every printed unsat core, and the
 * reason the core is worth printing at all only with it.
 *
 * An unsat core is A sufficient reason, chosen by the solver, and it is not the
 * set of assumptions the claim depends on. MEASURED on a model with
 * `mtow = 18.5`, `mtowCapA {mtow <= 20}` and `mtowCapB {mtow <= 22}` all in
 * scope: z3's core for `mtow <= 25.0 [kg]` is `{axiom:…mtowCapB, goal:…}` — as
 * small as any sufficient set could be here, naming the WEAKEST of the three
 * reasons, and not naming the model's own value at all. Swapping the two caps'
 * declaration order did not move the pick. So both false readings are live, and the dangerous one
 * is the second: an axiom absent from a core may still carry the claim.
 *
 * It is not the word `minimal` either, and that word is reserved: `consistency
 * --minimize` runs a deletion loop and is what earns it. Nothing here deletes.
 */
export const CORE_SUFFICIENCY_NOTE =
  'the set z3 returned is sufficient, not minimal: an axiom listed here may not have been ' +
  'needed, and an axiom NOT listed may still carry the claim';

/** `axiom:Foo::bar#2` → `{ kind: 'axiom', name: 'Foo::bar' }`. */
export function coreLabelParts(label: string): { kind: string; name: string } {
  const at = label.indexOf(':');
  if (at < 0) return { kind: '', name: label };
  // The `#2` suffix is `encodeScript`'s own disambiguation of two assertions
  // that mangled to one label — an artefact of the script, not part of any
  // name — so it is dropped for display and the member is still counted once
  // per occurrence by every caller that counts.
  return { kind: label.slice(0, at), name: label.slice(at + 1).replace(/#\d+$/, '') };
}

/** How many members of a core carry this label kind. */
export function coreCount(core: readonly string[], kind: string): number {
  return core.filter((label) => coreLabelParts(label).kind === kind).length;
}

/** What this engine concluded about one obligation. */
export type SmtOutcome =
  /** `A ∧ P ∧ ¬G` unsat, `A ∧ P` sat, axioms sat. The only claim word that is a proof. */
  | 'proved'
  /** A counterexample with every feature at its model value, confirmed in process. */
  | 'refuted'
  /** A counterexample obtained only because `--free` released a value the model states. */
  | 'design-admitted'
  /** `A ∧ P` unsat: the premises cannot all hold, so the goal was discharged for free. */
  | 'vacuous'
  /** `check(A)` unsat: every proof from this context would be a proof from a contradiction. */
  | 'axioms-inconsistent'
  /** A freed feature the context does not confine on both sides. */
  | 'free-unbounded'
  /** The solver did not answer inside its budget. */
  | 'timeout'
  /** A SAT witness the in-process evaluator would not confirm, or a partial context. */
  | 'witness-unconfirmed'
  /** Outside the fragment this lane encodes at all. `--allow-inconclusive` may forgive it. */
  | 'unsupported'
  /** The relation cannot be read at all, or the solver refused our own script. Never forgiven. */
  | 'not-evaluable';

/**
 * How many axioms this obligation's proof was drawn from, offered from, asked
 * with, and answered from — the four numbers `--why` reads and `--json`
 * publishes.
 *
 * It is a CENSUS and not a claim: it says how far the solver's own answer
 * narrowed the model's axiom set for this row, and nothing about which of them
 * the requirement depends on. The narrowing is what decides whether a
 * core-scoped staleness check is worth building at all, and it cannot be
 * decided by reasoning — measured, `examples/uav-isr.sysml` narrows not at all
 * (the core equals the footprint on both of its obligations) while
 * `examples/uav-power-budget.sysml` narrows on five of its six, 24 footprint
 * axioms to 9 core axioms in total.
 *
 * `scriptAxioms` counts ASSERTIONS and `footprintAxioms` counts ROWS, which is
 * why they are two numbers: an axiom whose body divides by a variable is
 * asserted twice — once as itself, once as the side condition the encoding adds
 * — and a reader comparing `coreAxioms` against the wrong one of the two would
 * read a narrowing that did not happen.
 */
export interface AxiomCensus {
  /** Every axiom row this run encoded from the model — the denominator. */
  modelAxioms: number;
  /** The axiom rows this obligation's read-closure kept — see {@link relevantAxioms}. */
  footprintAxioms: number;
  /** The assertions those rows put in the script, side conditions included. */
  scriptAxioms: number;
  /** How many `axiom:` labels the solver's own unsat core named. 0 where none did. */
  coreAxioms: number;
}

/** What this engine holds about one obligation, and everything the report prints. */
export interface SmtJudgement {
  outcome: SmtOutcome;
  /** The sentence a person reads. `proved` appears only for the outcome of that name. */
  detail: string;
  /** The assumptions, read at the model's values beside being asserted. */
  premises: PremiseReading[];
  /** The model's own values — populated only when nothing was freed. */
  bindings: ValueBinding[];
  /** The bound the claim holds within: which kind, and the sentence beside it. */
  boundKind: 'model-values' | 'free-variables' | 'timeout' | 'none';
  boundDetail: string;
  /** The two sides in coherent SI, when the unit-aware evaluator had them. */
  lhsSI?: number;
  rhsSI?: number;
  /** Both to their last digit, where the two above print alike and are not ({@link sidesText}). */
  exactSides?: readonly [string, string];
  dimension?: string;
  /** `check(¬G)` alone was unsat: proved, and true of every model. */
  tautology: boolean;
  /** The solver's own witness, as z3 wrote it. Empty unless a check answered sat. */
  witness: WitnessValue[];
  /** The `set-logic` the script the verdict came from declared. `''` when none ran. */
  logic: string;
  /** How many solver checks this row cost, including its share of step 0. */
  checks: number;
  /**
   * The `:named` labels of the NEGATION check's unsat core, sorted.
   *
   * Populated on `proved` and empty everywhere else, because that is the only
   * outcome whose core is about this obligation's proof: `axioms-inconsistent`
   * carries step 0's core (a property of the whole file) and `vacuous` carries
   * step 2's (a property of the premises), and both of those print their own
   * core in {@link detail} already. Three cores under one field name would be
   * three different claims read as one.
   *
   * Sorted for the reason {@link coreSentence} is sorted: z3's ordering of a
   * SET carries no meaning and was measured to move with worker-pool
   * contention, so a golden over the unsorted form tests the pool.
   *
   * AND ITS MEMBERSHIP MOVES TOO, which is why nothing in {@link detail} quotes
   * it and why no golden verdict pins it. Measured on `examples/uav-isr.sysml`,
   * one model, one tool, one seed: the endurance proof's core is SIX labels in a
   * fresh process and FIVE — the same four axioms and the goal, without the side
   * condition — when the same obligation is judged inside a test worker running
   * the whole verdict corpus of `test/campaign/verification.test.ts`. WHY the
   * two runs differ is NOT established, and no mechanism is asserted here: a
   * probe repeating the call, and one judging every model of that corpus first,
   * both return the six in one process. The observation is what this comment
   * rests on. Both cores are sufficient reasons and neither is wrong; a `detail`
   * string quoting either would put a solver's choice into the evidence record,
   * whose byte-identity across two runs over an unchanged file is a promise this
   * lane makes. It is printed by `verify --why`, which is a display on a spawned
   * run, and counted in {@link AxiomCensus}, which is `--json`.
   *
   * The set is SUFFICIENT, never minimal — see {@link CORE_SUFFICIENCY_NOTE},
   * which is the sentence anything printing this field has to print with it.
   */
  core: readonly string[];
  /**
   * The four axiom counts, or `null` where no script was built for this row.
   *
   * `null` rather than four zeroes: a row the encoder refused never had a
   * script, and "0 axioms in the script" is a measurement, not an absence.
   */
  axiomCensus: AxiomCensus | null;
  /**
   * The constraint class of what this verdict stood on (`../smt/classes`). A LABEL: no verdict word, code,
   * detail or script byte reads it, and nothing prints it yet. `unclassified` where the classifier failed.
   */
  classes: ClassStatement;
}

/** One judged row: the worklist row, and what this engine made of it. */
export interface SmtResult {
  row: Obligation;
  judgement: SmtJudgement;
}

/** How a run is bounded and what it releases. */
export interface SmtOptions {
  backend: Z3Backend;
  /** Features released by `--free`, already resolved to qualified names. */
  free?: ReadonlySet<string>;
  /** The per-check budget in ms. Every check in this file is bounded. */
  timeoutMs?: number;
  /**
   * The in-process readings the refuted-witness confirmation rereads this row against. A caller that
   * judged rows other than the model's own constraints (a synthetic link budget) supplies them; when
   * absent the model's own constraint checks are taken, exactly as before.
   */
  pointChecks?: ReadonlyMap<ElementId, ConstraintCheck>;
}

/* ─────────────────────────── resolving `--free` ──────────────────────────── */

/** What a `--free` spelling named, or the spellings that named nothing. */
export interface FreeResolution {
  /** Qualified name → the feature element it names. */
  features: Map<string, ElementId>;
  /** The qualified names, which is what the engine and the record carry. */
  qualifiedNames: Set<string>;
  /** Spellings that resolved to no feature at all. */
  unresolved: string[];
  /** Bare spellings that named MORE than one element of the user's model. */
  ambiguous: Array<{ spelling: string; candidates: string[] }>;
  /** Spellings that resolved to an element no relation in the worklist reads. */
  unread: Array<{ spelling: string; qualifiedName: string }>;
}

/**
 * Resolve every `--free` spelling to a feature of the user's model.
 *
 * A SPELLING THAT FREES NOTHING IS REFUSED, never ignored. `--free` changes
 * what a verdict means — it turns a violation into a design the model admits,
 * and it turns a pinned variable into one a counterexample may move — so a
 * spelling that quietly freed nothing would print a verdict under a bound the
 * record then claimed was in force. THREE WAYS a spelling can free nothing, and
 * all three are refused rather than ignored; the caller raises them as one
 * usage error:
 *
 *  1. **It names nothing at all** — a misspelling. The obvious one, and the
 *     only one the first draft caught.
 *  2. **It names more than one thing.** A bare feature name is accepted only
 *     when it is unique, because `--free mass` over two `mass` attributes
 *     silently released the first one the model walk happened to reach.
 *  3. **It names something no relation READS.** MEASURED, on the shipped
 *     example: `--free UAVSurveillanceSystem::uav` resolves to the part usage,
 *     which is no relation's variable, so it released nothing — and the run
 *     printed `proved` and exited 0 under a header reading "with uav released",
 *     where the intended `--free uav.cruisePower` is `design-admitted` and
 *     exits 2. A typo that turns exit 2 into a green build is the worst shape a
 *     flag can have, and refusing it is the only reading under which the header
 *     stays true. (The bare `uav` reaches rule 2 first there — the part usage
 *     and each requirement's `subject uav` all declare the name.)
 *
 * Three spellings are accepted because all three are what a person has in front
 * of them: the qualified name (`A::B::cruisePower`), the dotted path a relation
 * body writes (`uav.cruisePower`), and a bare feature name unique in scope. The
 * dotted path is resolved through {@link idScopeFor} over the user's own
 * packages — the same resolver a relation body goes through, so a name that
 * works in a constraint works here.
 *
 * A SPELLING MAY CARRY QUOTE MARKS. The maps above are keyed by unquoted names,
 * so `QS::P::'K x'` missed every one of them while `QS::P::K x` resolved; each
 * spelling is tried as written and then in its unquoted segment form
 * ({@link refSegments}). A dotted path the name walk withholds (`u.k`, where the
 * walk cannot follow the binding's end and so offers only `u.w`) is resolved the
 * way a relation body resolves it — {@link resolveFullName} over each user
 * package — as a last resort, after every map misses; the feature it denotes
 * enters the result under that feature's own qualified name, so the measure
 * stands on the same symbol the qualified spelling does.
 *
 * `rows` is the worklist the run will judge, and it is what rule 3 is answered
 * against: the question is not "is this a feature?" but "would releasing it
 * change any relation this run reads?", and only the worklist knows.
 */
export function resolveFreeFeatures(
  model: Model,
  spellings: readonly string[],
  rows: readonly Obligation[] = [],
  opts: { measure?: boolean } = {},
): FreeResolution {
  const scope = new Map<string, ElementId>();
  for (const el of model.all()) {
    if (el.attrs.isLibrary === true || el.attrs.implicit === true) continue;
    if (!el.eClass.endsWith('Package')) continue;
    for (const [name, id] of idScopeFor(model, el.id)) if (!scope.has(name)) scope.set(name, id);
  }
  const byQualifiedName = new Map<string, ElementId>();
  // BARE NAMES ARE COUNTED SEPARATELY, because `idScopeFor` cannot answer this
  // question: it offers a bare name for the feature a relation body would read
  // — a nested one only where exactly one feature below has the name — and
  // was FIRST-WINS once, so two `mass` attributes in two part definitions
  // collapsed to one entry and `--free mass` silently released whichever the
  // model walk reached first. The count is taken over the user's own names (by
  // effective name: an unnamed `:>> mass` is `mass`), which is what "unique in
  // scope" means to the person typing it.
  const byDeclaredName = new Map<string, Set<ElementId>>();
  for (const el of model.all()) {
    if (el.attrs.isLibrary === true || el.attrs.implicit === true) continue;
    // By the name the lane's symbols carry: an unnamed redefinition (`attribute
    // :>> load = 50.0` in `p`) is `R::p::load`, as every relation reads it.
    byQualifiedName.set(effectiveQualifiedName(model, el.id), el.id);
    const declared = effectiveNameOf(model, el);
    if (declared === undefined || declared === '') continue;
    const seen = byDeclaredName.get(declared);
    if (seen) seen.add(el.id);
    else byDeclaredName.set(declared, new Set([el.id]));
  }

  // What `freed()` below tests, gathered once: a feature is released only if a
  // relation reads it as a variable, or if it is the feature a feature-value
  // axiom binds. Anything else is a name the run would carry and never use.
  const readable = new Set<string>();
  for (const r of rows) {
    for (const v of r.vars) readable.add(v.qualifiedName);
    if (r.role === 'axiom' && r.source === 'feature-value') readable.add(r.element.qualifiedName);
  }
  // An INSTANCE's own symbol (`R::p1::g`, for `p1.g` over `part def G {
  // attribute g; }`) names that instance's value: spelled as the symbol, or as
  // the dotted path a relation reads it by (`p1.g`), it releases that one.
  const bySymbol = new Map<string, ElementId>();
  for (const r of rows) for (const v of r.vars) if (v.instance) bySymbol.set(v.qualifiedName, v.featureId);
  const definitions = sharedDefinitions(model);
  const pathSymbol = new Map<string, { symbol: string; same: boolean; enclosing: ReadonlyArray<{ instance: string; reader: ElementId }> }>();
  for (const el of model.all()) {
    if (el.attrs.isLibrary === true || el.attrs.implicit === true) continue;
    if (!el.eClass.endsWith('Package')) continue;
    for (const [name, d] of definitions.denote(el.id)) {
      if (pathSymbol.has(name)) continue;
      pathSymbol.set(name, { symbol: definitions.symbolOf(d), same: definitions.valueRef(d)?.at === undefined, enclosing: d.enclosing });
    }
  }
  // The symbol a dotted path names. A MEASURE read through an instance no
  // relation reads, which changes nothing its value reads, is bounded by the
  // feature's own: the instance holds exactly what every instance holds, and
  // no fact of its own. A release is never widened so: it would free every
  // instance's value where one was asked for. What a type asserts of a part of
  // it (`a.x <= 4.0` in S) holds of that part of each S, `s2.a` too.
  const inType = (at: { symbol: string; enclosing: ReadonlyArray<{ instance: string; reader: ElementId }> }): string | undefined => {
    for (const e of at.enclosing) {
      const reader = model.get(e.reader);
      if (reader === undefined || !at.symbol.startsWith(`${e.instance}::`)) continue;
      for (const g of generalizationsOf(model, reader.id)) {
        const symbol = `${effectiveQualifiedName(model, g.id)}${at.symbol.slice(e.instance.length)}`;
        if (g.attrs.isLibrary !== true && readable.has(symbol)) return symbol;
      }
    }
    return undefined;
  };
  const symbolAt = (spelling: string, id: ElementId): string => {
    const at = pathSymbol.get(spelling);
    if (!at) return effectiveQualifiedName(model, id);
    if (opts.measure && at.same && !readable.has(at.symbol)) return inType(at) ?? effectiveQualifiedName(model, id);
    return at.symbol;
  };

  const features = new Map<string, ElementId>();
  const qualifiedNames = new Set<string>();
  const unresolved: string[] = [];
  const ambiguous: Array<{ spelling: string; candidates: string[] }> = [];
  const unread: Array<{ spelling: string; qualifiedName: string }> = [];
  // The user's own packages, in model order: the scopes the last-resort
  // resolution below walks, over the same elements `scope` was built from.
  const packages = [...model.all()].filter(
    (el) => el.attrs.isLibrary !== true && el.attrs.implicit !== true && el.eClass.endsWith('Package'),
  );
  for (const spelling of spellings) {
    // Each spelling is tried as written FIRST, then in its unquoted segment
    // form ({@link refSegments}), through the same order, first hit wins. The
    // raw try is what keeps a name the walk itself offers under its quoted key
    // (`'a.b'`, for a feature whose name holds a dot) resolving exactly as it
    // did; the normalised try is what makes a quoted spelling reach the feature
    // its unquoted twin names (`QS::P::'K x'` and `'K x'`).
    const normalised = refSegments(spelling).join('::');
    const forms = normalised !== '' && normalised !== spelling ? [spelling, normalised] : [spelling];
    let hit: { form: string; id: ElementId; walked: boolean; named: Set<ElementId> } | undefined;
    for (const form of forms) {
      const exact = byQualifiedName.get(form) ?? bySymbol.get(form);
      // Only a BARE name can be ambiguous: a qualified name is exact and a dotted
      // path is a route, so neither can name two things. A bare name the scope
      // offers no feature for — it offers a nested one only where exactly one
      // has the name — is still a name the person typed: counted below.
      const bare = exact === undefined && !form.includes('.') && !form.includes('::');
      const declared = bare ? byDeclaredName.get(form) : undefined;
      const id = exact ?? scope.get(form) ?? (declared ? [...declared][0] : undefined);
      if (id === undefined) continue;
      hit = {
        form,
        id,
        walked: exact === undefined && scope.has(form),
        named: bare ? (declared ?? new Set([id])) : new Set([id]),
      };
      break;
    }
    // EVERY MAP AND THE NAME WALK MISSED: resolve the spelling the way a
    // relation body resolves it ({@link resolveFullName}) in each user
    // package's scope, keeping only the model's OWN features. One is the
    // feature; more than one is the ambiguity the maps answer above (refused
    // through the same sentence); none leaves the spelling unresolved, and so
    // refused exactly as before. This is the dotted path the refusal sentence
    // invites: the walk withholds `u.k` where it cannot follow the binding's
    // end, and the resolver reaches the definition's feature the qualified
    // `RS::U::k` names.
    //
    // A copy the reading machinery keeps per instance (`impl-…`, an implicit
    // projection of a feature into one context) is NOT accepted, and neither is
    // a library element (the maps above exclude both). Resolving a spelling to
    // an implicit copy would move a MEASURE that the model's own feature does
    // not name: measured, `--measure A7::q2::p::extra` and `--measure
    // N::Q0::p::load` name nothing today and would bound the per-instance copy,
    // so the fallback would widen what a run claims by more than the spelling
    // that missed the walk. It keeps refusing them.
    if (hit === undefined) {
      const found = new Set<ElementId>();
      for (const pkg of packages) {
        const el = resolveFullName(model, spelling, pkg.id, {
          accept: (e) => e.attrs.implicit !== true && e.attrs.isLibrary !== true && isFeatureMetaclass(e.eClass),
        });
        if (el !== undefined) found.add(el.id);
      }
      if (found.size === 1) {
        hit = { form: spelling, id: [...found][0]!, walked: false, named: found };
      } else if (found.size > 1) {
        ambiguous.push({ spelling, candidates: [...found].map((e) => model.qualifiedName(e)).sort() });
        continue;
      }
    }
    if (hit === undefined) {
      unresolved.push(spelling);
      continue;
    }
    if (hit.named.size > 1) {
      ambiguous.push({
        spelling,
        candidates: [...hit.named].map((e) => model.qualifiedName(e)).sort(),
      });
      continue;
    }
    // The id enters `features` through the rule every hit has always used: a
    // symbol the worklist keys by an instance (`R::p1::g`) and a walked path
    // keep the symbol they resolved by; anything else keeps the feature's own
    // qualified name. A fallback id is not walked, so it takes the feature's
    // own — a path an instance reads otherwise keeps its instance symbol, and
    // nothing that already resolved changes meaning.
    const qualifiedName = bySymbol.has(hit.form)
      ? hit.form
      : hit.walked
        ? symbolAt(hit.form, hit.id)
        : effectiveQualifiedName(model, hit.id);
    if (rows.length > 0 && !readable.has(qualifiedName)) {
      unread.push({ spelling, qualifiedName });
      continue;
    }
    features.set(qualifiedName, hit.id);
    qualifiedNames.add(qualifiedName);
  }
  return { features, qualifiedNames, unresolved, ambiguous, unread };
}

/** Every feature a `--free` spelling could name, for the sentence that refuses one. */
export function freeableFeatures(rows: readonly Obligation[]): string[] {
  const out = new Set<string>();
  for (const r of rows) for (const v of r.vars) out.add(v.qualifiedName);
  return [...out].sort();
}

/* ──────────────────────────────── the run ───────────────────────────────── */

/** One encoded row, kept beside the row it came from. */
interface EncodedRow {
  row: Obligation;
  /** `undefined` when the row could not be encoded — the reason is on the row. */
  encoded?: EncodedRelation;
  /** The variables as THIS relation reads them: its own scale, its own free set. */
  vars: EncodeVariable[];
  /** Why it did not encode, when it did not. */
  refusal?: Refusal;
}

/**
 * Judge every `obligation` row of a worklist with the solver.
 *
 * The whole worklist is passed in, exactly as the literal engine takes it: the
 * axioms and premises of an obligation are rows of the same list, and an engine
 * given only the obligations would prove each one against an empty context.
 */
export async function judgeBySmt(
  model: Model,
  rows: readonly Obligation[],
  opts: SmtOptions,
): Promise<SmtResult[]> {
  const free = opts.free ?? new Set<string>();
  const timeoutMs = opts.timeoutMs ?? undefined;
  const backend = opts.backend;

  // One sweep of the numeric surface for the whole run — the same surface the
  // literal engine reads, which is what makes the differential gate of §5 a
  // comparison of two engines rather than of three evaluators.
  const checks = checksOfRows(opts.pointChecks ?? checksByRow(checkConstraints(model)), rows);

  const encodedRows = rows.map((row) => encodeRow(row, free));
  const byId = new Map<ElementId, EncodedRow>(encodedRows.map((e) => [e.row.element.id, e]));

  // A feature-value axiom that PINS a freed feature is dropped: that is what
  // `--free` means. Nothing else is dropped — a `bind` edge and an `assert`
  // are separate statements about the model, and silently deleting them would
  // widen the design space past what the reader asked for.
  // The axiom set, chosen by the SAME predicate the model-level `footprintOf`
  // reads — `axiomsOf` over the rows — so a footprint computed without an
  // encoder cannot name an axiom this run did not carry.
  const axiomIds = new Set<ElementId>(axiomsOf(rows, free).map((r) => r.element.id));
  const axioms = encodedRows.filter((e) => axiomIds.has(e.row.element.id));
  const premisesByRequirement = new Map<ElementId, EncodedRow[]>();
  for (const e of encodedRows) {
    if (e.row.role !== 'premise' || !e.row.requirement) continue;
    const list = premisesByRequirement.get(e.row.requirement.id);
    if (list) list.push(e);
    else premisesByRequirement.set(e.row.requirement.id, [e]);
  }

  const axiomAssertions = assertionsOf(axioms, 'axiom');
  const axiomVars = variablesOf(axioms);
  const axiomsRefused = axioms.filter((e) => e.encoded === undefined);
  // An asserted relation this tool does not read in every instance it holds in, through a usage that subsets a
  // feature an instance reads otherwise, or a subsetting usage that states a value of its own there ({@link
  // subsettingUnread}): whether the axioms hold together is unknown where it reaches.
  const unreadStatements = subsettingUnread(model).flatMap((s): UnreadStatement[] => {
    if (s.relation === undefined) return [s];
    const own = axioms.find((e) => e.row.instance === undefined && e.row.element.id === s.relation);
    return own === undefined ? [] : [{ ...s, about: statementAbout(model, [own.row.element.id, ...own.row.vars.map((v) => v.featureId)].map((id) => model.get(id))) }];
  });

  // STEP 0, once per run. Every obligation below stands on this answer — its
  // status, reason and core: its model is read and never printed.
  const consistency = await backend.check(
    scriptOf(axiomVars, axiomAssertions, axioms).text,
    { timeoutMs, witness: false },
  );

  const memo: DerivationMemo = new Map();
  const scopes = new Map<ElementId, Map<string, ElementId>>();
  const out: SmtResult[] = [];
  for (const row of rows) {
    if (row.role !== 'obligation') continue;
    const premises = (row.requirement ? premisesByRequirement.get(row.requirement.id) : undefined) ?? [];
    const readings = premises.map((p) => readPremise(p.row, checks));
    out.push({
      row,
      judgement: await judgeOne(model, {
        row: byId.get(row.element.id) ?? encodeRow(row, free),
        readings,
        axioms,
        axiomsRefused,
        premises,
        consistency,
        unreadStatements,
        scopes,
        backend,
        free,
        timeoutMs,
        checks,
        memo,
      }),
    });
  }
  return out;
}

/**
 * The footprint this engine would compute for one obligation, as element ids.
 *
 * EXPORTED FOR ONE TEST, and the test is the reason the model-level twin is
 * allowed to exist. `footprintOf` (`src/semantics/obligations.ts`) computes the
 * same read-closure without an encoder, because the staleness rule is
 * synchronous and reachable from the browser bundle; this function is the
 * ENCODER'S answer, and `test/campaign/verification.test.ts` asserts the two
 * sets are equal over every case of the verdict corpus. Without it the twin
 * would be a re-derivation nobody could check, and a re-derivation that drifted
 * would scope a proof's staleness to axioms the proof did not stand on.
 *
 * No solver: {@link relevantAxioms} is syntactic, so this costs an encode and
 * nothing else.
 *
 * `null` where this row never had a script — the encoder refused the goal, so
 * no closure was taken. That is the same distinction {@link AxiomCensus} makes
 * by being `null` rather than four zeroes.
 */
export function encodedFootprint(
  rows: readonly Obligation[],
  obligation: Obligation,
  free: ReadonlySet<string> = new Set<string>(),
): ReadonlySet<ElementId> | null {
  const encodedRows = rows.map((row) => encodeRow(row, free));
  const axiomIds = new Set<ElementId>(axiomsOf(rows, free).map((r) => r.element.id));
  const axioms = encodedRows.filter((e) => axiomIds.has(e.row.element.id));
  const premises = encodedRows.filter(
    (e) =>
      e.row.role === 'premise' &&
      e.row.requirement !== null &&
      obligation.requirement !== null &&
      e.row.requirement.id === obligation.requirement.id,
  );
  const goal = encodedRows.find((e) => e.row.element.id === obligation.element.id)?.encoded;
  if (goal === undefined) return null;
  const { kept } = relevantAxioms(axioms, premises, goal);
  return new Set<ElementId>(kept.map((e) => e.row.element.id));
}

/** Encode one row's body under its OWN scale decision and the caller's free set. */
function encodeRow(row: Obligation, free: ReadonlySet<string>): EncodedRow {
  const vars = encodeVariables(row.vars, row.sortPerVar, {
    scaled: row.scaled,
    free: freeSpellings(row.vars, free),
  });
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
 * The free set as {@link encodeVariables} wants it — by PATH as well as by
 * qualified name.
 *
 * `--free` is resolved to qualified names, and the encoder matches a variable
 * on either spelling; passing both means a freed feature is freed in every
 * relation that reads it, whatever dotted path that relation happens to write.
 */
function freeSpellings(
  vars: readonly ContractVariable[],
  free: ReadonlySet<string>,
): Set<string> {
  const out = new Set<string>(free);
  for (const v of vars) if (free.has(v.qualifiedName)) out.add(v.path);
  return out;
}

/** The labelled assertions of a set of encoded rows, skipping the refused ones. */
function assertionsOf(rows: readonly EncodedRow[], kind: 'axiom' | 'premise'): ScriptAssertion[] {
  const out: ScriptAssertion[] = [];
  for (const e of rows) {
    if (!e.encoded) continue;
    out.push({ kind, name: nameOf(e.row), term: e.encoded.term });
    for (const side of e.encoded.sideConditions) {
      out.push({ kind: 'side', name: nameOf(e.row), term: side.term });
    }
  }
  return out;
}

/** The label a row's assertion carries — a qualified name, never an element id. */
function nameOf(row: Obligation): string {
  return row.element.qualifiedName || row.expression;
}

/** Every variable the rows may read, deduplicated by qualified name. */
function variablesOf(rows: readonly EncodedRow[]): EncodeVariable[] {
  const out: EncodeVariable[] = [];
  const seen = new Set<string>();
  for (const e of rows) {
    for (const v of e.vars) {
      if (seen.has(v.qualifiedName)) continue;
      seen.add(v.qualifiedName);
      out.push(v);
    }
  }
  return out;
}

/** Build one script; the fragment word is free-relative, the logic line is not. */
function scriptOf(
  variables: readonly EncodeVariable[],
  assertions: readonly ScriptAssertion[],
  rows: readonly EncodedRow[],
): ReturnType<typeof encodeScript> {
  return encodeScript({
    variables,
    assertions,
    nonlinear: rows.some((e) => e.encoded?.nonlinear === true),
    syntacticNonlinear: rows.some((e) => e.encoded?.syntacticNonlinear === true),
  });
}

/* ───────────────────────────── one obligation ───────────────────────────── */

interface JudgeInput {
  row: EncodedRow;
  readings: PremiseReading[];
  axioms: readonly EncodedRow[];
  axiomsRefused: readonly EncodedRow[];
  premises: readonly EncodedRow[];
  consistency: CheckOutcome;
  /** What the model says and the axioms leave out ({@link subsettingUnread}). */
  unreadStatements: readonly UnreadStatement[];
  /** The numeric surface's name → feature map of each context it was asked about, for the run. */
  scopes: Map<ElementId, Map<string, ElementId>>;
  backend: Z3Backend;
  free: ReadonlySet<string>;
  timeoutMs: number | undefined;
  checks: ReadonlyMap<ElementId, ConstraintCheck>;
  /** One derivation memo for the run's SI readings (the literal engine's reason). */
  memo: DerivationMemo;
}

/**
 * What one judgement saw on its way, kept so that its constraint class can be read afterwards. A label's
 * input: nothing in this file branches on it.
 */
interface JudgeTrace {
  /** The axioms the read-closure kept, and the symbols it reached ({@link relevantAxioms}). */
  relevant?: { kept: readonly EncodedRow[]; reached: ReadonlySet<string> };
  /** The negation script (step 1), once it was built: the script whose logic the verdict names. */
  script?: ReturnType<typeof encodeScript>;
  /** The verdict word came out of {@link partialAntecedent}, the numeric surface's re-read of refused context. */
  partial?: boolean;
}

/**
 * One obligation, judged, and sorted into its constraint class.
 *
 * The judgement is {@link judgeOneInner}'s, byte for byte; the class is read from the trace it left, inside a
 * `try`, so that a gap in the class register is an `unclassified` statement and never a changed verdict.
 */
async function judgeOne(model: Model, input: JudgeInput): Promise<SmtJudgement> {
  const trace: JudgeTrace = {};
  const judged = await judgeOneInner(model, { ...input, trace });
  return { ...judged, classes: classesOfJudgement(model, input, trace, judged) };
}

/** Why nothing is proved or refuted here: the model's axioms contradict one another, or its own values; `undefined` where not. */
function contradictionOf(model: Model, input: JudgeInput): string | undefined {
  if (input.consistency.status === 'unsat') {
    return (
      'the axiom set is unsatisfiable, so nothing can be proved from it: a proof from a ' +
      'contradiction is void. ' +
      (input.consistency.core.length > 0
        ? `core: ${coreSentence(input.consistency.core)}`
        : 'the solver named no core')
    );
  }
  // AN ASSERTED RELATION A GATE REFUSED THAT THE CHECK READS VIOLATED: the model contradicts itself at its own values,
  // and step 0, which never saw the relation, cannot say so. `assert constraint c2 { mode == "manual" }` over `mode =
  // "auto"` reached no goal, and `p.x <= 3.0` was proved, "assumptions satisfiable"; a conjunct of an asserted
  // conjunction is its clause's row ({@link axiomCheckOf}). Not where it reads a feature released: the model's own
  // values are then no binding.
  const contradicted = input.axiomsRefused.find(
    (e) =>
      e.row.source === 'assert' &&
      // The check reads the CLAUSE whole: none of its conjuncts may read a feature released, or another one's
      // falsehood would be blamed on this one.
      ![...input.axioms, ...input.axiomsRefused].some(
        (a) =>
          clauseRowIdOf(model, a.row.element.id) === clauseRowIdOf(model, e.row.element.id) &&
          a.row.vars.some((v) => input.free.has(v.qualifiedName)),
      ) &&
      input.checks.get(clauseRowIdOf(model, e.row.element.id))?.result === 'violated',
  );
  if (contradicted === undefined) return undefined;
  return (
    `the axiom set is unsatisfiable at the model's own values: the asserted \`${contradicted.row.expression}\` ` +
    `(${contradicted.row.element.qualifiedName}) is false there, as the check reads it, and a gate refused it ` +
    `(${contradicted.refusal?.reason ?? 'refused'}), so step 0 never saw it. A proof from a contradiction is void`
  );
}

/** The first assumption of a relation read at the values alone that does not hold there: one that is false, else one not known. */
function unmetPremise(input: JudgeInput): { reading: PremiseReading; why: string } | undefined {
  const readings = input.premises.map((p, i) => {
    const reading = input.readings[i]!;
    const freed = p.vars.some((v) => v.free);
    return freed ? { reading: { ...reading, holds: 'unknown' as const }, why: 'it reads a feature that was released' } : { reading, why: reading.detail };
  });
  return readings.find((r) => r.reading.holds === 'fails') ?? readings.find((r) => r.reading.holds === 'unknown');
}

/**
 * One obligation, judged in the order the plan fixes.
 *
 * The order is not a style choice. Encodability is answered before any solver
 * call, because there is nothing to ask; the axiom set is answered before the
 * goal, because a proof from a contradiction is void; the freed features are
 * answered before the negation check, because a sat answer over a one-sided
 * domain is a fabricated counterexample and must never be printed as a
 * refutation.
 */
async function judgeOneInner(model: Model, input: JudgeInput & { trace: JudgeTrace }): Promise<Omit<SmtJudgement, 'classes'>> {
  const { row } = input;
  // THE POINT THE CLAIM WAS READ AT is the model's own values only when nothing
  // this obligation's proof reads was released. Keyed on the row's own
  // variables rather than on the run's `--free` list: releasing a feature this
  // obligation never mentions changes nothing about it, and reporting its
  // bound as "free variables" would name a release that was not in force here.
  const rowFreed = row.vars.some((v) => v.free);
  const base = {
    premises: input.readings,
    // Filled in per branch, from the same predicate the BOUND is chosen by —
    // see the `point` binding below, and the branches before it that have no
    // proof context to read a free count out of.
    bindings: [] as ValueBinding[],
    tautology: false,
    witness: [] as WitnessValue[],
    logic: '',
    checks: 0,
    // Both filled in below the point where a script exists to measure. A row
    // that never reached one keeps these: no core, and no census rather than a
    // census of zeroes.
    core: [] as readonly string[],
    axiomCensus: null as AxiomCensus | null,
  };

  // Nothing to ask a solver about.
  if (row.refusal) {
    const refusal = row.refusal;
    // A refused row has NO proof context, so the only release that could reach
    // it is one on its own variables — which is what `rowFreed` answers.
    // The unit-aware pair, on the same precondition the literal engine reads it
    // under: a row with no readable body has no comparison to print.
    const refusedSI = row.row.node !== null ? quantities(model, row.row, input.memo, input.checks.get(row.row.element.id)) : {};
    const refusedPoint = rowFreed ? {} : { bindings: modelBindings(model, row.row, input.checks.get(row.row.element.id)), ...refusedSI };
    if (row.row.status === 'no-formal-clause') {
      return {
        ...base,
        ...refusedPoint,
        outcome: 'unsupported',
        detail: `nothing to encode: ${refusal.detail}`,
        boundKind: 'none',
        boundDetail: 'no relation was encoded, so nothing is claimed',
      };
    }

    // A RELATION NO ENGINE CAN ENCODE MAY STILL BE FALSE AT THE MODEL'S OWN
    // VALUES, AND THAT IS A VIOLATION WHOEVER READS IT.
    //
    // `--allow-inconclusive` may lower "outside the fragment" to exit 0 — that
    // is the whole point of the code. §2 says it may never do so OVER A
    // VIOLATION, and until this branch existed it did: `bus.seats % 2 == 0`
    // with `seats = 13` is refused by the gates (`%` has no encoding) and read
    // `violated` by the numeric surface, so `--engine literal` exited 1 with
    // `verification/refuted` while `--engine smt --allow-inconclusive` exited
    // 0 on the same file — and `auto` resolves to `smt`, so that was the
    // DEFAULT invocation going green over a requirement the tool itself calls
    // false.
    //
    // The claim is stated for what it is: a point evaluation on the surface
    // both engines share, never a solver refutation. No proof is available for
    // a relation nothing encoded, and the sentence says so rather than
    // borrowing the negation-check wording.
    const check = input.checks.get(row.row.element.id);
    // …OF THE FEATURES THE RELATION NAMES. A `violated` the numeric surface
    // read over a different feature is no violation of this one, exactly as it
    // confirms no counterexample of it (`confirm`): `x % 4.0 >= 3.5` in a P
    // whose own `x` has no value was read at a nested part's `x = 7.0` and
    // printed refuted, exit 1. The two surfaces then read the relation
    // differently, which nothing forgives.
    const elsewhere = !rowFreed && check?.result === 'violated' ? readElsewhere(model, row.row, input.scopes) : undefined;
    if (elsewhere) {
      return {
        ...base,
        ...refusedPoint,
        outcome: 'not-evaluable',
        detail:
          `the check reads \`${elsewhere.path}\` as ${elsewhere.check} where this relation names ` +
          `${elsewhere.encoder}, so its \`violated\` is a reading of a different feature — and a gate refuses the ` +
          `relation for the solver lane (${refusal.reason}: ${refusal.detail}), so nothing reads it as written. ` +
          '`--allow-inconclusive` does not forgive it',
        boundKind: 'none',
        boundDetail: 'no relation was encoded, and the point reading is of another feature, so nothing is claimed',
      };
    }
    // Nor where the axioms contradict one another, unless they may not be the file's: then nothing is read from them, this
    // neither, and the caller says so of whatever is answered here.
    const theFiles = sharedDefinitions(model).withheldCauses().length === 0;
    const context = !rowFreed && check?.result === 'violated' && theFiles ? contradictionOf(model, input) : undefined;
    if (context !== undefined) {
      return { ...base, ...refusedPoint, outcome: 'axioms-inconsistent', detail: context, boundKind: 'none', boundDetail: 'no obligation was decided — the context contradicts itself' };
    }
    // A FALSE GUARANTEE IS A VIOLATION ONLY UNDER ITS ASSUMPTIONS, read where the literal engine reads them: `assume { s.i > 9
    // } require { s.i % 7 > 2 }` at i = 7 asks nothing of the design, and was refuted here and vacuous there.
    const unmet = !rowFreed && check?.result === 'violated' ? unmetPremise(input) : undefined;
    if (unmet !== undefined) {
      return {
        ...base,
        ...refusedPoint,
        outcome: unmet.reading.holds === 'fails' ? 'vacuous' : 'not-evaluable',
        detail:
          (unmet.reading.holds === 'fails'
            ? `vacuous at the model's values: the assumption \`${unmet.reading.expression}\` is false here, so the requirement is ` +
              'discharged by an antecedent that does not hold and says nothing about the design'
            : `\`${row.row.expression}\` is false at the model's values, and whether its assumption \`${unmet.reading.expression}\` holds is ` +
              `not known (${unmet.why}), so it is no violation: \`--allow-inconclusive\` does not forgive it`) +
          ` — a gate refuses the relation for the solver lane (${refusal.reason}: ${refusal.detail}), so it is read at the values alone`,
        boundKind: 'model-values',
        boundDetail: 'every feature at the value the model binds it to, read on the check — nothing was encoded',
      };
    }
    if (!rowFreed && check?.result === 'violated') {
      const si = refusedSI;
      return {
        ...base,
        ...refusedPoint,
        outcome: 'refuted',
        detail:
          `refuted with every feature at its model value: \`${row.row.expression}\` is false on the ` +
          'check' +
          (si.lhsSI !== undefined && si.rhsSI !== undefined
            ? ` (${sidesText(si)}${si.dimension ? ` in ${si.dimension}` : ''}, coherent SI)`
            : '') +
          ` — a gate refuses this relation for the solver lane (${refusal.reason}: ${refusal.detail}), ` +
          'so no proof is available for it either way, but a requirement that is false at the values ' +
          'the model states is a violation whichever engine reads it and no flag forgives one',
        boundKind: 'model-values',
        boundDetail:
          'every feature at the value the model binds it to, read on the check — nothing ' +
          `was encoded, so this is a point evaluation and not a proof${siSentence(si)}`,
      };
    }
    // WHICH SURFACE REFUSED IS PART OF THE ANSWER, and it decides whether a
    // flag may forgive the row.
    //
    // `--allow-inconclusive`'s scope is the GATES': `obligations --missing`
    // reports what they refused, and the forgivable code means "a well-formed
    // relation whose shape is outside the fragment". A refusal the gates did
    // NOT make — the row arrived `encodable: true` and the encoder turned it
    // down — is a relation the two surfaces of this tool read differently, and
    // the conservative reading of that is the only honest one: nobody could
    // read it as a claim, so nothing may lower it to exit 0.
    //
    // Found by the differential gate rather than reasoned out: `constraint c {
    // a + + 2 }` (test/fixtures/agent-authoring/L2-double-operator) is not a
    // proposition at all. The numeric surface reports it `unknown` and the
    // literal engine calls it `verification/not-evaluable`, which nothing
    // forgives; this engine called it `unsupported-construct`, which
    // `--allow-inconclusive` lowers — so one malformed constraint body was a
    // green build under `--engine smt` and exit 2 under `--engine literal`, on
    // one file. Two engines with two scopes for one flag is exactly what
    // exporting `isOutsideTheFragment` was meant to prevent.
    const gatesRefusedToo = row.row.encodable !== true;
    return gatesRefusedToo && isOutsideTheFragment(refusal.reason)
      ? {
          ...base,
          ...refusedPoint,
          outcome: 'unsupported',
          detail: `outside the fragment this lane encodes (${refusal.reason}): ${refusal.detail}`,
          boundKind: 'none',
          boundDetail: 'no relation was encoded, so nothing is claimed',
        }
      : {
          ...base,
          ...refusedPoint,
          outcome: 'not-evaluable',
          detail:
            `${refusalHead(refusal.reason, refusal.detail)} ` +
            `(${refusal.reason}): ${unreadCall(model, row.row.instance?.baseId ?? row.row.element.id) ?? refusal.detail}. ` +
            (gatesRefusedToo
              ? ''
              : 'The unit gates passed this relation and the encoder refused it, so the two ' +
                'surfaces of this tool read it differently. ') +
            refusalTail(refusal.reason, refusal.detail),
          boundKind: 'none',
          boundDetail: 'no relation was encoded, so nothing is claimed',
        };
  }

  const goal = row.encoded as EncodedRelation;
  // Only the axioms this obligation can actually reach — see {@link relevantAxioms}.
  const { kept: axioms, reached } = relevantAxioms(input.axioms, input.premises, goal);
  input.trace.relevant = { kept: axioms, reached };
  const context = [...axioms, ...input.premises, row];
  const variables = variablesOf([...context]);
  // THE POINT THE CLAIM WAS READ AT, from the SAME predicate the bound is
  // chosen by. Keyed on this obligation's own proof CONTEXT rather than on the
  // goal's variables: `uav.endurance >= 45 [min]` reads only `endurance`, and
  // `--free uav.cruisePower` reaches it through the derived equation — so a
  // goal-keyed test called nothing released, and a `design-admitted` row
  // carried `witness: model-values` naming the model's own point plus an SI
  // pair (2835.69 vs 2700) that reads as the requirement HOLDING, on the row
  // reporting that it fails. Where the context released anything, there is no
  // single point to name and none is offered.
  const si: Sides =
    countFree(variables) === 0 ? quantities(model, row.row, input.memo, input.checks.get(row.row.element.id)) : {};
  const point = countFree(variables) === 0 ? { bindings: modelBindings(model, row.row, input.checks.get(row.row.element.id)), ...si } : {};
  const axiomAssertions = assertionsOf(axioms, 'axiom');
  const premiseAssertions = assertionsOf(input.premises, 'premise');
  const goalSides: ScriptAssertion[] = goal.sideConditions.map((s: SideCondition) => ({
    kind: 'side' as const,
    name: nameOf(row.row),
    term: s.term,
  }));
  const assumed = [...axiomAssertions, ...premiseAssertions, ...goalSides];
  const bound = (kind: SmtJudgement['boundKind'], detail: string) => ({ boundKind: kind, boundDetail: detail });
  // The census, from the point a script exists to take it over. `core` is
  // passed in rather than read from a variable because only one branch below
  // has one: everything else reports the same three numbers with `coreAxioms`
  // at 0, which is what "no core was named here" looks like as a measurement.
  const census = (core: readonly string[] = []): AxiomCensus => ({
    modelAxioms: input.axioms.length,
    footprintAxioms: axioms.length,
    scriptAxioms: axiomAssertions.length,
    coreAxioms: coreCount(core, 'axiom'),
  });

  // STEP 0's answer, read here so every obligation reports it.
  const contradiction = contradictionOf(model, input);
  if (contradiction !== undefined) {
    return {
      ...base,
      ...point,
      outcome: 'axioms-inconsistent',
      axiomCensus: census(),
      checks: 1,
      detail: contradiction,
      ...bound('none', `no obligation was decided — the context contradicts itself${input.consistency.status === 'unsat' ? '' : ' at the model’s values'}`),
    };
  }
  // An axiom read in some instances only (an asserted relation read through a usage that subsets a feature an
  // instance reads otherwise, in a shape this tool does not read again there): the axiom set the solver found
  // satisfiable is not the model's, which may contradict itself in that instance. Nothing is claimed over what it is
  // about; a question that reads nothing of it stands without it, as beside a relation a gate refused.
  const leftOut = input.consistency.status === 'sat' ? unreadHere(model, input, row, axioms, reached) : undefined;
  if (leftOut !== undefined) {
    // A value the author has yet to write is the first thing to say, and only they can add it.
    const check = input.checks.get(row.row.element.id);
    return {
      ...base,
      ...point,
      outcome: 'not-evaluable',
      axiomCensus: census(),
      checks: 1,
      detail:
        `${check?.result === 'unknown' ? `${check.message}; besides, ` : ''}${leftOut.sentence}; so whether the model's axioms hold together is unknown, and a proof over an axiom set ` +
        'this tool could not read whole is not a proof. ' +
        '`--allow-inconclusive` does not forgive it',
      ...bound('none', 'no obligation was decided — the axiom set was not read whole'),
    };
  }
  if (input.consistency.status !== 'sat') {
    return {
      ...base,
      ...point,
      outcome: input.consistency.status === 'unknown' ? 'timeout' : 'not-evaluable',
      axiomCensus: census(),
      checks: 1,
      detail:
        input.consistency.status === 'unknown'
          ? `the axiom set could not be shown satisfiable (${input.consistency.reason || 'unknown'} after ` +
            `${input.consistency.timeoutMs} ms), and a proof over an axiom set nobody has checked is not a proof`
          : `the solver refused the axiom script this tool produced: ${input.consistency.reason}. ` +
            'That is a defect in this tool, not in the model',
      ...bound('none', 'no obligation was decided'),
    };
  }

  let checks = 1;
  // ONE encoding of the negation script, read for its logic line here and sent
  // to the solver at step 1 below. It was encoded twice — the same arguments,
  // the same bytes — and the second copy was there only to be checked; a core
  // read back from a script this function did not keep would be labels nothing
  // in it could be matched against.
  const negationScript = scriptOf(
    variables,
    [...assumed, { kind: 'goal', name: nameOf(row.row), term: notTerm(goal.term) }],
    context,
  );
  input.trace.script = negationScript;
  const logic = negationScript.logic;

  // THE TWO-SIDED RULE, before the negation check and blocking it. Only over
  // the freed features this obligation's own context reads: a feature released
  // on the command line that no assertion in this proof mentions cannot put a
  // witness anywhere, and refusing an obligation over it would report a bound
  // that was not in force for it.
  const near = reachedPastNoFixed(axioms, input.premises, goal);
  for (const v of variables) {
    if (!v.free || !near.has(v.qualifiedName)) continue;
    const unbounded = await unboundedSide(input.backend, variables, assumed, context, v, input.timeoutMs);
    checks += unbounded.checks;
    if (unbounded.side) {
      return {
        ...base,
        ...point,
        outcome: 'free-unbounded',
        axiomCensus: census(),
        checks,
        logic,
        detail:
          `freed feature ${v.qualifiedName} is unbounded ${unbounded.side}: the axioms and premises ` +
          `admit a value beyond ±${FREE_DOMAIN_BOUND} in its stored magnitude, and a witness outside ` +
          'the physical domain is not a counterexample. This tool derives no domain axiom from a ' +
          'quantity kind — it does not know that a power or a mass is non-negative — so the premise ' +
          'has to say so on both sides before a verdict is available',
        ...bound(
          'free-variables',
          `${countFree(variables)} freed feature(s); confinement was asked at ±${FREE_DOMAIN_BOUND} ` +
            `in stored magnitudes and ${v.qualifiedName} escaped it ${unbounded.side}`,
        ),
      };
    }
  }

  // STEP 1: is the negation satisfiable?
  const negation = await input.backend.check(negationScript.text, {
    timeoutMs: input.timeoutMs,
    variables: variables.map((v) => v.qualifiedName),
  });
  checks += 1;

  if (negation.status === 'unknown') {
    return {
      ...base,
      ...point,
      outcome: 'timeout',
      axiomCensus: census(),
      checks,
      logic,
      detail:
        `unknown after ${negation.timeoutMs} ms (${negation.reason || 'no reason given'}) — the solver ` +
        'was asked and did not answer, so nothing is claimed either way. It was not retried with a ' +
        'weaker encoding',
      ...bound('timeout', `a single bounded check of ${negation.timeoutMs} ms in ${logic}`),
    };
  }
  if (negation.status === 'error') {
    return {
      ...base,
      ...point,
      outcome: 'not-evaluable',
      axiomCensus: census(),
      checks,
      logic,
      detail:
        `the solver refused the script this tool produced: ${negation.reason}. That is a defect in ` +
        'this tool, not in the model, and it is never folded into the undecided codes a flag may forgive',
      ...bound('none', 'the script was refused, so nothing was decided'),
    };
  }

  if (negation.status === 'unsat') {
    // STEP 2: was the antecedent satisfiable at all?
    const antecedentScript = scriptOf(variables, assumed, context);
    const antecedent = await input.backend.check(antecedentScript.text, {
      timeoutMs: input.timeoutMs,
      variables: variables.map((v) => v.qualifiedName),
    });
    checks += 1;
    // A VACUITY DUE ONLY TO THE GOAL'S OWN DEFINEDNESS is not a vacuity. Each
    // goal guard holds only on the path KerML evaluates its operand on (a5
    // F4a), so where the axioms and the premises are satisfiable without those
    // guards, every point they hold at evaluates the goal at a zero divisor:
    // the goal is undefined wherever they hold, which is not-evaluable, never a
    // vacuous pass. A premise in the core changes nothing of that: `assume d ==
    // 0.0` beside `x / d <= 1.0` is satisfied at d = 0. The labels are read by
    // position, not by name: a premise may carry its requirement's name.
    if (antecedent.status === 'unsat' && goalSides.length > 0) {
      // One label per assumed assertion, in order: the positional reading below stands on it. The script's TYPE
      // FLOORS are appended after the request's own assertions (a5 E1), so they are one more count, not one more
      // assumption — and the requested labels are its first `assumed.length` ones.
      const requestLabels = antecedentScript.labels.slice(0, assumed.length);
      if (antecedentScript.labels.length !== assumed.length + antecedentScript.typeAxioms.length) {
        throw new Error('scriptOf: labels are no longer the request’s assertions plus its type floors');
      }
      const sideLabels = requestLabels.slice(assumed.length - goalSides.length);
      const inCore = goal.sideConditions.filter((_, i) => antecedent.core.includes(sideLabels[i]!));
      if (inCore.length > 0) {
        const without = await input.backend.check(
          scriptOf(variables, [...axiomAssertions, ...premiseAssertions], context).text,
          { timeoutMs: input.timeoutMs, witness: false },
        );
        checks += 1;
        if (without.status === 'sat') {
          const isAssumed = requestLabels.slice(axiomAssertions.length, axiomAssertions.length + premiseAssertions.length).some((l) => antecedent.core.includes(l));
          const holders = isAssumed ? 'the axioms and the assumptions' : 'the axioms';
          const divisors = [...new Set(inCore.flatMap((s) => s.variables))];
          return {
            ...base,
            ...point,
            outcome: 'not-evaluable',
            axiomCensus: census(),
            checks,
            logic,
            detail:
              `not evaluable at the model's values: the relation divides by \`${divisors.join('`, `')}\`, which ` +
              `${holders} fix at 0 wherever they hold (core: ${coreSentence(antecedent.core)})`,
            ...bound('none', `the goal is undefined wherever ${holders} hold, so nothing is claimed`),
          };
        }
      }
    }
    // Nor is it one where an assumption divides by 0: that its divisor is another number is asked for reading it, and is
    // no fact of the design. Where the rest can hold without that, whether the assumption does is not known.
    if (antecedent.status === 'unsat' && premiseAssertions.some((x) => x.kind === 'side')) {
      const without = await input.backend.check(
        scriptOf(variables, [...axiomAssertions, ...premiseAssertions.filter((x) => x.kind !== 'side')], context).text,
        { timeoutMs: input.timeoutMs, witness: false },
      );
      checks += 1;
      if (without.status !== 'unsat') {
        const divisors = [...new Set(input.premises.flatMap((e) => e.encoded?.sideConditions.flatMap((x) => x.variables) ?? []))];
        return {
          ...base,
          ...point,
          outcome: 'not-evaluable',
          axiomCensus: census(),
          checks,
          logic,
          detail:
            `not evaluable at the model's values: an assumption divides by \`${divisors.join('`, `')}\`, which is 0 wherever the rest of ` +
            'what is stated and assumed can hold, so whether the assumption holds is not known',
          ...bound('none', 'an assumption is undefined there, so nothing is claimed'),
        };
      }
    }
    if (antecedent.status === 'unsat') {
      return {
        ...base,
        ...point,
        outcome: 'vacuous',
        axiomCensus: census(),
        checks,
        logic,
        detail:
          'the premises are unsatisfiable under the axioms, so the obligation is discharged ' +
          'by an antecedent that cannot hold and says nothing about the design' +
          (antecedent.core.length > 0 ? `. core: ${coreSentence(antecedent.core)}` : ''),
        ...bound('none', 'nothing satisfies the assumptions, so there is no point the claim holds at'),
      };
    }
    if (antecedent.status !== 'sat') {
      return {
        ...base,
        ...point,
        outcome: 'timeout',
        axiomCensus: census(),
        checks,
        logic,
        detail:
          `the negation was unsat, but the assumptions could not be shown satisfiable ` +
          `(${antecedent.reason || antecedent.status} after ${antecedent.timeoutMs} ms). A pass without a ` +
          'satisfiable-assumptions witness is a pass that may be vacuous, so this row stays undecided',
        ...bound('timeout', `a bounded check of ${antecedent.timeoutMs} ms in ${logic}`),
      };
    }

    // AN ASSUMPTION OVER A VALUE THIS TOOL DOES NOT READ HERE cannot be read
    // at the model either. Its name is a symbol of its own, shared with the
    // goal of the same requirement, so `assume p.e >= 10.0` / `require p.e >=
    // 9.0` was PROVED although P's equation makes `p.e` 6 — the assumption is
    // false at the model, and the pass vacuous. Whether it is cannot be
    // decided here, so no pass is printed: undecided, as the literal engine
    // files an assumption that does not evaluate.
    const unreadPremise = input.premises.find((p) => (p.row.unread?.length ?? 0) > 0);
    if (unreadPremise) {
      return {
        ...base,
        ...point,
        outcome: 'not-evaluable',
        axiomCensus: census(),
        checks,
        logic,
        detail:
          `proof not claimed: A ∧ P ∧ ¬G is unsat, but the assumption \`${unreadPremise.row.expression}\` reads ` +
          `${(unreadPremise.row.unread ?? []).map((n) => `\`${n}\``).join(', ')} — a value whose definition is ` +
          'written in another context, which this tool does not read here — so whether it holds at the model, and so whether ' +
          'this pass is vacuous, is undecided. That value exists in the model, and `--allow-inconclusive` does not ' +
          'forgive it',
        ...bound('none', 'an assumption turns on a value this tool does not read here, so nothing is claimed'),
      };
    }

    // AN ASSUMPTION NO SURFACE READS — one over a name its own clause declares,
    // which its owner's scope answers with another feature (`shadowedNamesOf`
    // of ../defining-equation) — was refused, so the proof above stood on the
    // other assumptions alone. Whether it holds at the model is undecided, and
    // so is whether this pass is vacuous: `assume constraint { in y = 100.0; y
    // <= 10.0 }` is false, and the requirement says nothing about the design.
    const shadowedPremise = input.premises.find((p) => (p.row.shadowed?.length ?? 0) > 0);
    if (shadowedPremise) {
      return {
        ...base,
        ...point,
        outcome: 'not-evaluable',
        axiomCensus: census(),
        checks,
        logic,
        detail:
          `proof not claimed: A ∧ P ∧ ¬G is unsat without the assumption \`${shadowedPremise.row.expression}\`, ` +
          `which no surface reads (${(shadowedPremise.row.encodable as Refusal).detail}). Whether it holds at the ` +
          'model, and so whether this pass is vacuous, is undecided, and `--allow-inconclusive` does not forgive it',
        ...bound('none', 'an assumption no surface reads may make the pass vacuous, so nothing is claimed'),
      };
    }

    // A VALUE THE FEATURE ONLY STARTS WITH, and that the model's own behaviour
    // changes, was an axiom of this proof, which then says nothing of the
    // values after it.
    const start = onlyAtTheStart(model, contextReach(row, axioms, input.premises, reached).features, () => waysRead(model, [row, ...input.premises, ...axioms].map((e) => e.row)));
    if (start !== undefined) {
      return {
        ...base,
        ...point,
        outcome: 'not-evaluable',
        axiomCensus: census(),
        checks,
        logic,
        detail: `proof not claimed: A ∧ P ∧ ¬G is unsat with the values the model states, but ${atTheStartSentence(start)}`,
        ...bound('none', 'the relation is shown for the start of the behaviour alone, so nothing is claimed'),
      };
    }

    // THE ASSUMPTIONS WERE SHOWN SATISFIABLE WITHOUT EVERY RELATION THEY STAND
    // ON — see {@link partialAntecedent}.
    const partial = partialAntecedent(model, input, row, axioms, reached, countFree(variables) > 0);
    if (partial) {
      input.trace.partial = true;
      return {
        ...base,
        ...point,
        ...partial,
        axiomCensus: census(),
        checks,
        logic,
      };
    }

    // STEP 3: is the goal true of every model, whatever the context says?
    const alone = await input.backend.check(
      scriptOf(row.vars, [{ kind: 'goal', name: nameOf(row.row), term: notTerm(goal.term) }], [row]).text,
      { timeoutMs: input.timeoutMs, witness: false },
    );
    checks += 1;
    const tautology = alone.status === 'unsat';
    const core = sortedCore(negation.core);
    // A PROOF AT THE MODEL'S OWN VALUES IS CONFIRMED, as a refutation is.
    // With nothing in this proof released, every symbol is pinned to the
    // value the model states, and the numeric surface reads the same relation
    // at those values. It decides a tie by the decimals written, as this
    // engine does (the tie rule of ../exact), so `e != 3544.6153846 [s]` over
    // 640 Wh / 650 W is satisfied on both; where it reads the relation
    // VIOLATED all the same, the two readings disagree about something else,
    // and printing `proved` beside a violation would be a pass the tool's own
    // other reading contradicts. It is reported undecided, with both readings.
    //
    // A RELEASE DOES NOT TAKE THE MODEL'S OWN POINT OUT OF THE CLAIM. With
    // `--free`, `proved` says the goal holds for EVERY value of the freed
    // features the assumptions admit — the model's own values among them,
    // whenever every assumption holds there. If the numeric surface reads the
    // goal violated at that point, the universal claim is contradicted by the
    // tool's own reading of one of its instances, however the release was
    // chosen (an unrelated feature freed was enough to step around the guard
    // above).
    const pointCheck = input.checks.get(row.row.element.id);
    const freed = countFree(variables) > 0;
    const atModelPoint = !freed || input.readings.every((p) => p.holds === 'holds');
    if (pointCheck?.result === 'violated' && atModelPoint) {
      return {
        ...base,
        ...point,
        outcome: 'witness-unconfirmed',
        axiomCensus: census(),
        checks,
        logic,
        detail:
          `proof not confirmed: A ∧ P ∧ ¬G is unsat in exact arithmetic, but ` +
          (freed
            ? `the model's own values — where every assumption holds — are a point the proof covers over its ` +
              `${countFree(variables)} freed feature(s), and the check reads this relation as ` +
              `\`violated\` there (${pointCheck.message}). `
            : `with nothing freed the check reads this relation as \`violated\` at the model's values ` +
              `(${pointCheck.message}). `) +
          'A pass the tool’s own evaluator contradicts is not a pass',
        ...bound('none', 'the proof and the point evaluation disagree, so nothing is claimed'),
      };
    }
    if (alone.status !== 'sat' && !tautology) {
      return {
        ...base,
        ...point,
        outcome: alone.status === 'unknown' ? 'timeout' : 'not-evaluable',
        axiomCensus: census(),
        checks,
        logic,
        detail:
          `the negation was unsat, but whether the relation is true whatever the model says was not answered ` +
          `(${alone.reason || alone.status}${alone.status === 'unknown' ? ` after ${alone.timeoutMs} ms` : ''}). A pass that may say ` +
          'nothing about the design is not counted as one, so this row stays undecided',
        ...bound('none', 'the relation may be true of every model, so nothing is claimed'),
      };
    }
    return {
      ...base,
      ...point,
      outcome: 'proved',
      tautology,
      checks,
      logic,
      witness: antecedent.witness,
      core,
      axiomCensus: census(core),
      detail:
        `A ∧ P ∧ ¬G unsat, ${logic}, ` +
        `${variables.length - countFree(variables)} fixed / ${countFree(variables)} free, ` +
        `timeout ${negation.timeoutMs} ms; assumptions satisfiable` +
        (tautology ? TAUTOLOGY_SAID : ''),
      ...bound(
        countFree(variables) === 0 ? 'model-values' : 'free-variables',
        (countFree(variables) === 0
          ? `every feature at the value the model binds it to; ${variables.length} symbol(s), 0 free` +
            `${siSentence(si)}`
          : `${countFree(variables)} freed feature(s), each confined on both sides within ` +
            `±${FREE_DOMAIN_BOUND} in stored magnitudes; ${variables.length} symbol(s)`) +
          solverSentence(input.backend),
      ),
    };
  }

  // SAT: a candidate counterexample. Nothing below prints it as a violation
  // until the tool's own evaluator agrees with it.
  const witness = negation.witness;
  const confirmation = confirm(model, row, rereadPoint(negation), input, countFree(variables) > 0);
  // A witness over a name the numeric surface reads no value for here, where
  // that surface is undecided: the answer depends on a value this tool does
  // not read — filed as the literal engine files it, as a limit of the tool.
  const unread =
    !confirmation.ok && countFree(variables) === 0
      ? unreadOutcome(model, row.row, input.checks.get(row.row.element.id))
      : undefined;
  if (unread) {
    return {
      ...base,
      ...point,
      outcome: 'not-evaluable',
      axiomCensus: census(),
      checks,
      logic,
      detail: unread.detail,
      ...bound('none', 'the relation turns on a value this tool does not read here, so nothing is claimed'),
    };
  }
  if (!confirmation.ok) {
    return {
      ...base,
      ...point,
      outcome: 'witness-unconfirmed',
      axiomCensus: census(),
      checks,
      logic,
      witness,
      detail: whyLeftOpen(model, row.row.vars.map((v) => v.featureId)) ?? `witness not confirmed: ${confirmation.why}. A counterexample this tool cannot reproduce is not a violation`,
      ...bound('none', 'a witness was found and not confirmed, so nothing is claimed'),
    };
  }
  // A REFUTATION AT THE MODEL'S VALUES NEEDS EVERY ASSUMPTION TO HOLD THERE.
  // With nothing released the witness is the model's own point only for the
  // symbols the model pins, and `confirm` re-reads the GOAL alone. An
  // assumption over a symbol nothing pins — a value this tool does not read
  // here, a feature with no value, a calculation over a parameter — is met by
  // the solver's choice of it: `assume p.e >= 10.0`, over P's `e == x * 2.0`
  // (6), was satisfied by e = 10 and the requirement printed refuted, exit 1,
  // where at the model's values the assumption is false and `assume ⇒
  // require` holds. The numeric surface reads each assumption at those values
  // (`readings`, the literal engine's reading); a refutation is published only
  // where every one of them holds, and otherwise nothing is claimed.
  if (countFree(variables) === 0) {
    const open = input.readings.find((p) => p.holds !== 'holds');
    if (open) {
      return {
        ...base,
        ...point,
        outcome: 'not-evaluable',
        axiomCensus: census(),
        checks,
        logic,
        witness,
        detail:
          `refutation not claimed: a counterexample was found with nothing freed, but the assumption ` +
          `\`${open.expression}\` reads \`${open.holds}\` on the check at the model's values ` +
          `(${open.detail}) — so the witness met it by a value the model does not state, and whether the ` +
          'requirement applies at the model, and so whether it is violated there, is undecided. ' +
          '`--allow-inconclusive` does not forgive it',
        ...bound('none', 'an assumption does not hold at the model’s values as read, so the counterexample is not claimed'),
      };
    }
  }
  // A REFUTATION NEEDS THE WHOLE CONTEXT — the whole context OF THIS
  // OBLIGATION, which is not the whole model.
  //
  // `axiomsRefused` is the run-level set, and reading it directly made one
  // refused feature value anywhere in a file suppress every refutation in it:
  // `attribute parity = seats % 2` shares no symbol with `bus.mass <= 2000
  // [kg]` and cannot possibly exclude a witness for it, yet it downgraded a
  // confirmed counterexample to `verification/not-evaluable` (exit 2) while
  // `--engine literal` reported the same row `refuted` (exit 1) on the same
  // file. Only a refusal that touches a symbol the goal or its premises READ
  // can exclude this witness, and `reached` is the closure {@link
  // relevantAxioms} already computes for exactly that question — compared by
  // FEATURE as well, through the reach test every command shares
  // ({@link refusalReaches}): a refused row over a value this tool does not
  // read here reads it by a symbol of its own. A refusal with no readable
  // variables at all is kept: its reach is unknown, and the conservative
  // reading of unknown is that it might matter — save a feature value's,
  // which is its own feature ({@link reachOfRow}).
  const reachedSet = contextReach(row, axioms, input.premises, reached);
  const droppedAxioms = input.axiomsRefused.filter((a) => refusalReaches(reachOfEncoded(model, input, row, a), reachedSet));
  // An assumption the solver is not given (`s.n % 2 == 0`) excludes nothing where the check reads it at the model's values and
  // reads the goal false there: with nothing freed, every one of them holds at that point (asked above).
  const atThePoint = countFree(variables) === 0 && input.checks.get(row.row.element.id)?.result === 'violated';
  const refusedPremises = atThePoint ? [] : input.premises.filter((p) => p.encoded === undefined);
  if (droppedAxioms.length > 0 || refusedPremises.length > 0) {
    const dropped = [...droppedAxioms, ...refusedPremises];
    return {
      ...base,
      ...point,
      outcome: 'witness-unconfirmed',
      axiomCensus: census(),
      checks,
      logic,
      witness,
      detail:
        `a counterexample was found under a PARTIAL context: ${dropped.length} relation(s) in the ` +
        `proof context were refused by a gate (${dropped
          .map((d) => `${d.row.element.qualifiedName}: ${d.refusal?.reason ?? 'refused'}`)
          .join('; ')}), and the very relation that was dropped may exclude this witness. A proof under ` +
        'a partial context would still be sound; a refutation is not',
      ...bound('none', 'the context was incomplete, so the counterexample is not claimed'),
    };
  }

  const freedWitness = witnessSentence(witness, variables);
  if (countFree(variables) > 0) {
    return {
      ...base,
      ...point,
      outcome: 'design-admitted',
      axiomCensus: census(),
      checks,
      logic,
      witness,
      detail:
        'design admitted by the model, not a violation of it: the counterexample exists only because ' +
        `--free released ${variables.filter((v) => v.free).map((v) => v.qualifiedName).join(', ')}, and a ` +
        '`=` value is a binding the model states. ' +
        'Re-run without --free for the verdict at the model’s own values',
      ...bound(
        'free-variables',
        `${countFree(variables)} freed feature(s), each confined within ±${FREE_DOMAIN_BOUND} in ` +
          `stored magnitudes${freedWitness}${solverSentence(input.backend)}`,
      ),
    };
  }
  return {
    ...base,
    ...point,
    outcome: 'refuted',
    axiomCensus: census(),
    checks,
    logic,
    witness,
    detail:
      `refuted with every feature at its model value: \`${row.row.expression}\` is false here` +
      (si.lhsSI !== undefined && si.rhsSI !== undefined
        ? ` (${sidesText(si)}${si.dimension ? ` in ${si.dimension}` : ''}, coherent SI)`
        : '') +
      ', confirmed by re-evaluation on the check',
    ...bound(
      'model-values',
      `every feature at the value the model binds it to; ${variables.length} symbol(s), 0 free` +
        `${siSentence(si)}`,
    ),
  };
}

/**
 * The axioms this obligation can reach, by shared symbols.
 *
 * WHY PRUNE AT ALL — it is not a performance decision, though it is also that.
 * A model states facts about every part it has, and an obligation about the
 * take-off mass proved under an axiom set that also mentions the data-link
 * frequency reports "12 fixed / 0 free" about a relation that reads one
 * variable. Worse, under `--free` it inherits every freed feature in the file:
 * releasing `cruisePower` made the MASS requirement inconclusive for
 * unboundedness in a variable its own proof never mentions.
 *
 * WHY IT IS SOUND. Assertions that share no variable with the goal, directly or
 * transitively, factorise: a satisfying assignment for the rest can always be
 * pasted onto one for the component, so dropping them changes neither
 * satisfiability nor unsatisfiability of `A ∧ P ∧ ¬G`. Step 0 has already
 * established that the WHOLE axiom set is satisfiable, which is what makes that
 * pasting available.
 *
 * WHY THE PREMISES SEED IT TOO, and are never themselves pruned. Step 2 asks
 * whether `A ∧ P` can hold at all, and a premise that shares no symbol with the
 * goal can still be unsatisfiable against an axiom — which is exactly the
 * vacuity this lane must not hide. So every premise is kept, and the closure is
 * seeded from the goal's symbols and theirs together.
 */
function relevantAxioms(
  axioms: readonly EncodedRow[],
  premises: readonly EncodedRow[],
  goal: EncodedRelation,
): { kept: EncodedRow[]; reached: Set<string> } {
  const reached = new Set<string>(goal.reads);
  for (const p of premises) for (const r of p.encoded?.reads ?? []) reached.add(r);
  const kept: EncodedRow[] = [];
  const taken = new Set<EncodedRow>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const a of axioms) {
      if (taken.has(a)) continue;
      const reads = a.encoded?.reads ?? [];
      // A refused axiom has no symbols to connect through; it is carried anyway
      // so the "a refutation needs the whole context" rule can still see it.
      if (a.encoded !== undefined && !reads.some((r) => reached.has(r))) continue;
      taken.add(a);
      kept.push(a);
      for (const r of reads) reached.add(r);
      grew = true;
    }
  }
  // `reached` is returned as well as used: it is the set the "a refutation
  // needs the whole context" rule is written over, and recomputing it there
  // would be a second reading of one closure.
  return { kept, reached };
}

/**
 * What of `axioms` the goal and the premises reach through no value the file fixes. With y fixed at 5, `x <= y` of any H and
 * `x <= y` of the h asked about are as good as two files: a value of the first released is in no witness against the second.
 */
function reachedPastNoFixed(axioms: readonly EncodedRow[], premises: readonly EncodedRow[], goal: EncodedRelation): ReadonlySet<string> {
  const fixed = new Set(axioms.filter((a) => a.row.source === 'feature-value' && a.encoded?.reads.length === 1).map((a) => a.encoded!.reads[0]!));
  const near = new Set<string>([...goal.reads, ...premises.flatMap((p) => p.encoded?.reads ?? [])]);
  for (let size = -1; size !== near.size; ) {
    size = near.size;
    for (const a of axioms) if (a.encoded?.reads.some((r) => near.has(r) && !fixed.has(r)) === true) for (const r of a.encoded.reads) near.add(r);
  }
  return near;
}

/** What the axioms of a run read: one list for each of its obligations. */
const axiomReads = new WeakMap<readonly EncodedRow[], Reads>();

/** What one refused row would have read of what the obligation `row` stands on ({@link refusalReaches}, {@link reachWhereAsked}). */
function reachOfEncoded(model: Model, input: JudgeInput, row: EncodedRow, e: EncodedRow): RefusalReach {
  const { axioms, premises } = input;
  const rowsOf = (all: readonly EncodedRow[], encoded: boolean): Obligation[] => all.filter((a) => (a.encoded !== undefined) === encoded).map((a) => a.row);
  let run = axiomReads.get(axioms);
  if (run === undefined) axiomReads.set(axioms, (run = whatIsRead(model, rowsOf(axioms, true), rowsOf(axioms, false))));
  const own = [row, ...premises];
  return reachWhereAsked(model, e.row, reachOfRow(e.row, e.vars.map((v) => v.qualifiedName)), [run, whatIsRead(model, rowsOf(own, true), rowsOf(own, false))]);
}

/** The feature a row of a written value gives it to. */
const valueFeature = (e: EncodedRow): ElementId => e.row.instance?.featureId ?? e.row.element.id;

/** What this obligation's asserted context reads: the goal, the premises, the encoded axioms kept. */
function contextReach(
  row: EncodedRow,
  axioms: readonly EncodedRow[],
  premises: readonly EncodedRow[],
  reached: ReadonlySet<string>,
): ReturnType<typeof reachedBy> {
  return reachedBy([
    ...[row, ...premises, ...axioms]
      .filter((e) => e.encoded !== undefined)
      .map((e) => ({ vars: e.row.vars, symbols: e.vars.map((v) => v.qualifiedName) })),
    { vars: [], symbols: reached },
  ]);
}

/**
 * What the axioms leave out ({@link subsettingUnread}) of what this obligation reads, or of the place it is read in. A
 * relation over the ends of a connection reads the features they are connected to, as the same relation written beside it.
 */
function unreadHere(model: Model, input: JudgeInput, row: EncodedRow, axioms: readonly EncodedRow[], reached: ReadonlySet<string>): UnreadStatement | undefined {
  if (input.unreadStatements.length === 0) return undefined;
  const places = [row, ...input.premises]
    .filter(({ row: r }) => r.instance === undefined || !overEndsOf(model, r.instance.contextId, r.expression))
    .flatMap(({ row: r }) => [r.element.id, r.instance?.contextId])
    .filter((id): id is ElementId => id !== undefined && model.has(id));
  const read = new Set([...places, ...contextReach(row, axioms, input.premises, reached).features]);
  return input.unreadStatements.find((s) => [...read].some((id) => isAbout(model, s, id)));
}

/** How the numeric surface reads one row at the model's values: a premise or assert, a value, or nothing. */
type ModelReading = 'holds' | 'fails' | 'unknown';

/**
 * "Assumptions satisfiable" over a PARTIAL antecedent, re-read at the model's
 * point — or `undefined` where the claim stands.
 *
 * Step 2 shows `A ∧ P` satisfiable, and a relation a gate refused is not in
 * `A ∧ P`. Dropping a relation makes a set EASIER to satisfy, so a proof
 * survives it and the satisfiable antecedent it stands on does not: `assume
 * p.x % 4.0 >= 3.5` beside `assume p.x >= 5.0 and p.x <= 5.5` holds nowhere,
 * and the proof printed "assumptions satisfiable"; at x = 5 the literal
 * engine called it vacuous; and a refused closed `assert { 7.0 % 4.0 == 0.0 }`
 * hid an axiom set that contradicts itself. So where a premise was refused, or
 * a refused axiom reaches this context ({@link refusalReaches}), the claim has
 * to be re-earned at the model's own point, through the numeric surface:
 *
 *  - the rows re-read are the refused ones, and every asserted one of the
 *    context that reads a feature the model gives a value the encoding does
 *    not pin — a value whose definition was refused, and what is derived from
 *    it, where the solver's point is free to differ from the model's;
 *  - an axiom among them the model's values VIOLATE is a contradiction of the
 *    model (`inconsistent-axioms`), and a premise they make FALSE is an
 *    antecedent that cannot hold (`vacuous`) — every value read is a binding,
 *    with nothing freed;
 *  - where every one HOLDS, the model's point (the solver's, for the features
 *    the model gives no value) satisfies the whole antecedent, and the proof
 *    stands;
 *  - anything else — a row the model's values do not decide, or a release, so
 *    that there is no model point at all — is `not-evaluable`, never forgiven.
 */
function partialAntecedent(
  model: Model,
  input: JudgeInput,
  row: EncodedRow,
  axioms: readonly EncodedRow[],
  reached: ReadonlySet<string>,
  freed: boolean,
): Pick<SmtJudgement, 'outcome' | 'detail' | 'boundKind' | 'boundDetail'> | undefined {
  const reachedSet = contextReach(row, axioms, input.premises, reached);
  // A binding names the feature of a part's definition where the goal reads the part's own (`P::D0::q`, `P::k::e::q`), so it is
  // not among the axioms reached; the value written for its other end is one of the feature all the same.
  const joining = input.axioms.filter((e) => e.row.source === 'bind' && e.encoded !== undefined && !axioms.includes(e) && e.row.vars.some((v) => reachedSet.features.has(v.featureId)));
  const joined = new Set(joining.flatMap((e) => e.row.vars.map((v) => v.featureId)));
  const dropped = [
    ...input.premises.filter((p) => p.encoded === undefined),
    ...axioms.filter(
      (a) => a.encoded === undefined && !isOfOneThing(a.row, row.row, reachedSet.symbols) && (refusalReaches(reachOfEncoded(model, input, row, a), reachedSet) || (a.row.source === 'feature-value' && joined.has(valueFeature(a)))),
    ),
  ];
  if (dropped.length === 0) return undefined;
  const named = dropped.map((d) => `${d.row.element.qualifiedName}: ${d.refusal?.reason ?? 'refused'}`).join('; ');
  const without =
    `the assumptions were shown satisfiable only without ${dropped.length} relation(s) of this proof's context ` +
    `that a gate refused (${named})`;
  if (freed) {
    return {
      outcome: 'not-evaluable',
      detail:
        `proof not claimed: A ∧ P ∧ ¬G is unsat, but ${without}, and with a feature released there is no model ` +
        'point to re-read them at — so whether this pass is vacuous is undecided. `--allow-inconclusive` does not ' +
        'forgive it',
      boundKind: 'none',
      boundDetail: 'the antecedent was shown satisfiable over a partial context, so nothing is claimed',
    };
  }

  const asserted = [...axioms, ...joining, ...input.premises].filter((e) => e.encoded !== undefined);
  const pinned = pinnedSymbols(model, asserted);
  const valued = new Map<ElementId, boolean>();
  const hasValue = (id: ElementId): boolean => {
    let v = valued.get(id);
    if (v === undefined) {
      v = 'value' in evaluateFeatureValue(model, id);
      valued.set(id, v);
    }
    return v;
  };
  // A value a gate refused, of a feature the rest of the context pins all the same: `q = if v >= 3 [°C] ? 500 [kg] else 1000 [kg]`
  // beside `bind q = e.q` and e's `assert q == 5000 [kg]`. That it has a value does not say the two agree.
  const twice = new Set(dropped.filter((e) => e.row.source === 'feature-value').map(valueFeature));
  // Where the solver's point may differ from the model's: a symbol of its own,
  // or a feature the model gives a value the encoding leaves free.
  const open = [
    ...dropped,
    ...asserted.filter((e) =>
      e.row.vars.some(
        (v) => v.symbol !== undefined || twice.has(v.featureId) || (!pinned.has(v.qualifiedName) && hasValue(v.featureId)),
      ),
    ),
  ];
  const readings = new Map(input.readings.map((p) => [p.clause.id, p]));
  const read = (e: EncodedRow): ModelReading => {
    if (e.row.role === 'premise') return readings.get(e.row.element.id)?.holds ?? 'unknown';
    // A refusal that is a defect, or a value this tool does not read here, is
    // no reading at the model's values whatever the evaluator would compute.
    if (e.refusal !== undefined && !isOutsideTheFragment(e.refusal.reason)) return 'unknown';
    if (e.row.source === 'feature-value' || e.row.source === 'calculation') {
      const el = model.get(e.row.element.id);
      return el && hasStatedValue(model, el) && hasValue(el.id) ? 'holds' : 'unknown';
    }
    if (e.row.source === 'assert') {
      const c = axiomCheckOf(model, input.checks, e.row.element.id)?.result;
      return c === 'satisfied' ? 'holds' : c === 'violated' ? 'fails' : 'unknown';
    }
    return 'unknown';
  };
  const readOf = open.map((e) => ({ e, reading: read(e) }));
  const contradiction = readOf.find((x) => x.e.row.role === 'axiom' && x.reading === 'fails');
  if (contradiction) {
    return {
      outcome: 'axioms-inconsistent',
      detail:
        `the axiom set is unsatisfiable at the model's own values: \`${contradiction.e.row.expression}\` is false ` +
        `there, and ${without}, so step 0 never saw it. A proof from a contradiction is void`,
      boundKind: 'none',
      boundDetail: 'no obligation was decided — the context contradicts itself at the model’s values',
    };
  }
  const empty = readOf.find((x) => x.e.row.role === 'premise' && x.reading === 'fails');
  if (empty) {
    return {
      outcome: 'vacuous',
      detail:
        `the premises are unsatisfiable under the axioms: the assumption \`${empty.e.row.expression}\` is false at ` +
        `the model's values, and ${without}, so the obligation is discharged by an antecedent that cannot hold ` +
        'and says nothing about the design',
      boundKind: 'none',
      boundDetail: 'nothing satisfies the assumptions, so there is no point the claim holds at',
    };
  }
  const unread = readOf.find((x) => x.reading !== 'holds');
  if (!unread) return undefined;
  return {
    outcome: 'not-evaluable',
    detail:
      `proof not claimed: A ∧ P ∧ ¬G is unsat, but ${without}, and ${unread.e.row.expression !== '' ? `\`${unread.e.row.expression}\`` : unread.e.row.element.qualifiedName} cannot be ` +
      "re-read at the model's values — so whether the assumptions can hold, and so whether this pass is vacuous, " +
      'is undecided. `--allow-inconclusive` does not forgive it',
    boundKind: 'none',
    boundDetail: 'the antecedent was shown satisfiable over a partial context, so nothing is claimed',
  };
}

/**
 * The symbols the encoded axioms pin to the value the model states, with
 * nothing freed: a literal value; a derived value, a calculation and an
 * asserted defining equation whose inputs are pinned; and either end of a
 * `bind` whose other end is.
 */
function pinnedSymbols(model: Model, rows: readonly EncodedRow[]): Set<string> {
  const pinned = new Set<string>();
  const symbolOfVar = (v: ContractVariable): string => v.symbol ?? v.qualifiedName;
  const defines = rows
    .filter((e) => e.row.role === 'axiom')
    .map((e) => {
      if (e.row.source === 'bind') return { e, defined: undefined as ContractVariable | undefined };
      const el = model.get(e.row.element.id);
      const target = e.row.source !== 'assert' ? e.row.element.id : el ? definedFeatureOf(model, el)?.id : undefined;
      return { e, defined: e.row.vars.find((v) => v.featureId === target) };
    });
  let grew = true;
  while (grew) {
    grew = false;
    for (const { e, defined } of defines) {
      if (e.row.source === 'bind') {
        const ends = e.row.vars.map(symbolOfVar);
        if (ends.some((x) => pinned.has(x))) {
          for (const x of ends) {
            if (pinned.has(x)) continue;
            pinned.add(x);
            grew = true;
          }
        }
        continue;
      }
      if (!defined || pinned.has(symbolOfVar(defined)) || defined.symbol !== undefined) continue;
      if (e.row.vars.every((v) => v === defined || pinned.has(symbolOfVar(v)))) {
        pinned.add(symbolOfVar(defined));
        grew = true;
      }
    }
  }
  return pinned;
}

/* ───────────────────── the constraint class of a judgement ───────────────────── */

const NO_SYMBOLS: ReadonlySet<string> = new Set<string>();

/** A row beside its encoding: what the classifier reads. Memoised on the worklist row, so it is paid once per run. */
const classOf = (model: Model, e: EncodedRow): RowClass =>
  classifyRow(e.row, { model, ...(e.encoded !== undefined ? { encoded: e.encoded } : {}) });

/** The sort of every symbol these rows may declare: what a script's own cell reads a Bool from a Real by. */
function sortsOf(rows: readonly EncodedRow[]): Map<string, VarSort> {
  const sorts = new Map<string, VarSort>();
  for (const v of variablesOf(rows)) sorts.set(v.qualifiedName, v.sort);
  return sorts;
}

/** Step 0 is one script for the whole run, so its statement is read once per run and shared by every row of it. */
const RUN_CLASSES = new WeakMap<readonly EncodedRow[], { statement: ClassStatement; pinned: ReadonlySet<string> }>();

function runClasses(model: Model, input: JudgeInput, z3: string): { statement: ClassStatement; pinned: ReadonlySet<string> } {
  const hit = RUN_CLASSES.get(input.axioms);
  if (hit) return hit;
  // Step 0 asserts every encoded axiom of the run (`judgeBySmt`), so those are the cells; a refused axiom is context refused.
  const script = scriptOf(variablesOf(input.axioms), assertionsOf(input.axioms, 'axiom'), input.axioms);
  const pinned = pinnedSymbolsOf(model, input.axioms.filter((e) => e.encoded !== undefined));
  const statement = rollUp({
    scope: 'run',
    query: 'verify',
    basis: 'solver',
    logic: script.logic,
    scripts: [scriptClassOf(script.shape, script.logic, sortsOf(input.axioms))],
    context: input.axioms.map((e) => classOf(model, e)),
    pinned,
    z3,
  });
  const made = { statement, pinned };
  RUN_CLASSES.set(input.axioms, made);
  return made;
}

/**
 * The constraint class of one judgement: which cells of the register what it stood on falls in, and what decided
 * its verdict word (`basisOf`: the trace, never the word alone).
 *
 * A LABEL. It reads the judgement and the trace and writes nothing back, and a throw anywhere here is the
 * `unclassified` statement and not a different verdict.
 *
 *  - A refused goal has no script and no context: its fence, and the basis `point-evaluation` where the numeric
 *    surface read it violated, `none` otherwise.
 *  - A step-0 outcome is the whole run's: the cells of every axiom, and the axioms script.
 *  - A proof's cells are the goal, the premises, the kept axioms in the read-closure, and the script the verdict
 *    names. A refused premise or kept axiom that the closure reaches is context refused (`partial-context`); one it
 *    does not reach is nothing this proof stood on, and is not listed.
 */
function classesOfJudgement(
  model: Model,
  input: JudgeInput,
  trace: JudgeTrace,
  judged: Omit<SmtJudgement, 'classes'>,
): ClassStatement {
  const refused = input.row.refusal !== undefined;
  const scope = !refused && input.consistency.status !== 'sat' ? 'run' : 'proof';
  try {
    const z3 = input.backend.version;
    const goal = classOf(model, input.row);
    // `unsupported` is the one outcome whose code `--allow-inconclusive` forgives (`ALLOW_INCONCLUSIVE_CODES`, checked
    // against it by the campaign test); a refused goal with any other outcome is never forgiven.
    const forgiven = judged.outcome === 'unsupported';
    const noFacts = { goalRefused: refused, dropped: false, partialAntecedent: false, goalSymbols: [] as string[] };
    if (refused) {
      return rollUp({
        scope: 'proof',
        query: 'verify',
        basis: basisOf(judged.outcome, noFacts, NO_SYMBOLS),
        logic: null,
        scripts: [],
        goal,
        context: [],
        pinned: NO_SYMBOLS,
        forgiven,
        z3,
      });
    }
    if (scope === 'run') {
      const run = runClasses(model, input, z3);
      return { ...run.statement, basis: basisOf(judged.outcome, noFacts, run.pinned), goal: goalOf(goal, run.pinned, false) };
    }

    const relevant = trace.relevant;
    if (relevant === undefined) throw new Error('the judgement left no trace of its read-closure');
    const { kept, reached } = relevant;
    const refusedKept = kept.filter((a) => a.encoded === undefined);
    const reachedSet = refusedKept.length > 0 ? contextReach(input.row, kept, input.premises, reached) : undefined;
    const droppedAxioms = refusedKept.filter((a) => refusalReaches(reachOfEncoded(model, input, input.row, a), reachedSet!));
    const dropped = [...input.premises.filter((p) => p.encoded === undefined), ...droppedAxioms];
    const context = [...kept.filter((a) => a.encoded !== undefined), ...input.premises, ...droppedAxioms].map((e) => classOf(model, e));
    const script = trace.script ? scriptClassOf(trace.script.shape, trace.script.logic, sortsOf([...kept, ...input.premises, input.row])) : undefined;
    // The axioms the script asserts decide `pinned`; it is only read for a nonlinear cell and for a refutation's witness.
    const cells = [goal, ...context];
    const needsPinned =
      judged.outcome === 'refuted' ||
      (script !== undefined && isNonlinearShape(script.shape)) ||
      cells.some((c) => c.shape !== null && isNonlinearShape(c.shape));
    const pinned = needsPinned ? pinnedSymbolsOf(model, kept.filter((a) => a.encoded !== undefined)) : NO_SYMBOLS;
    const freed = new Set(input.row.vars.filter((v) => v.free).map((v) => v.qualifiedName));
    return rollUp({
      scope: 'proof',
      query: 'verify',
      basis: basisOf(
        judged.outcome,
        {
          goalRefused: false,
          dropped: dropped.length > 0,
          partialAntecedent: trace.partial === true,
          goalSymbols: input.row.encoded!.reads,
          free: freed,
          textAsReal: goal.modifiers.includes('text-as-real'),
        },
        pinned,
      ),
      logic: trace.script?.logic ?? null,
      scripts: script ? [script] : [],
      goal,
      context,
      pinned,
      partialContext: dropped.length > 0,
      z3,
    });
  } catch {
    return unclassified(scope, 'verify');
  }
}

/**
 * Which solver answered, in the words a verdict has to name it by: `z3 5.3.1`,
 * the release and nothing after it (D2). z3's long form carries the 40-hex
 * commit (`5.3.1.0 <commit> z3-5.3.1`), which no reader of a sentence can use;
 * it stays in the evidence record's `flags.solver`, where a replay can name the
 * exact build.
 *
 * It goes in the BOUND rather than in the claim sentence, and that is
 * deliberate: the golden verdict corpus pins `detail`, and a claim sentence
 * carrying a version string would make every golden a pin on the solver
 * package's release schedule rather than on this tool's behaviour.
 *
 * IT NAMES THE SOLVER ONLY WHERE ITS ANSWER DECIDED THE OUTCOME. `proved` is
 * the negation's `unsat` and `design-admitted` is a `sat` under the release:
 * in both, the answer IS the verdict. `refuted` is not — z3's `sat` there is a
 * CANDIDATE counterexample, and the verdict is published only after `confirm`
 * re-reads the goal on the numeric surface, so that sentence would credit the
 * solver with a decision its answer did not make. The refuted site therefore
 * appends nothing (W1).
 * (The package is named nowhere in this file on purpose: the browser-build
 * guard in `test/integration/smt-z3.integration.test.ts` holds every source
 * that names it to the variable-specifier form, and this engine never imports
 * it at all — the backend is passed in.)
 */
function solverSentence(backend: Z3Backend): string {
  return `; decided by z3 ${backend.version}, seed ${backend.seed}`;
}

/**
 * An unsat core, in an order this tool chose rather than the one z3 happened to
 * build it in.
 *
 * A core is a SET of assertion labels and z3's ordering of it carries no
 * meaning — but this sentence is pinned in the L8 goldens, and MEASURED: the
 * same model produced `axiom:…flow, premise:…FlowCeiling` when its suite ran
 * alone and the two the other way round inside the full 138-file suite. A
 * golden that moves with the worker pool is a golden that tests contention, so
 * the set is sorted before it is printed and the diff is about behaviour again.
 */
function coreSentence(core: readonly string[]): string {
  return sortedCore(core).join(', ');
}

/** The same sort, as the SET it is — see {@link coreSentence} for why it exists. */
function sortedCore(core: readonly string[]): readonly string[] {
  return [...core].sort();
}

/** How many of these variables the caller released. */
function countFree(variables: readonly EncodeVariable[]): number {
  return variables.filter((v) => v.free).length;
}

/** The SI pair, printed beside a bound so a reader can check the comparison. */
function siSentence(si: Sides): string {
  if (si.lhsSI === undefined || si.rhsSI === undefined) return '';
  return `; compared as ${sidesText(si)}${si.dimension !== undefined ? ` in ${si.dimension}` : ''}, coherent SI`;
}

/** The freed features' witness values, for the bound sentence. Never for `detail`. */
function witnessSentence(
  witness: readonly WitnessValue[],
  variables: readonly EncodeVariable[],
): string {
  const freedNames = new Set(variables.filter((v) => v.free).map((v) => v.qualifiedName));
  if (freedNames.size === 0) return '';
  const shown = witness.filter((w) => freedNames.has(w.symbol));
  if (shown.length === 0) return '';
  return `; witness ${shown.map((w) => `${w.symbol} = ${w.term}`).join(', ')} (stored magnitudes)`;
}

/**
 * Is a freed feature unbounded on either side under this context?
 *
 * Two bounded checks per freed feature — see {@link FREE_DOMAIN_BOUND} for why
 * confinement is what is actually asked, and why the failure direction of that
 * approximation is the safe one.
 */
async function unboundedSide(
  backend: Z3Backend,
  variables: readonly EncodeVariable[],
  assumed: readonly ScriptAssertion[],
  rows: readonly EncodedRow[],
  v: EncodeVariable,
  timeoutMs: number | undefined,
): Promise<{ side: 'above' | 'below' | null; checks: number }> {
  const symbol = symbolOf(v.qualifiedName);
  if (symbol === undefined) return { side: null, checks: 0 };
  // Read through `to_real` for an Int-sorted feature, exactly as the encoder
  // reads one, so the comparison against a Real bound is well-sorted.
  const read = v.sort === 'Int' ? `(to_real ${symbol})` : symbol;
  const bound = exactNumeral(FREE_DOMAIN_BOUND);
  let checks = 0;
  for (const [side, term] of [
    ['above', `(> ${read} ${bound})`],
    ['below', `(< ${read} (- ${bound}))`],
  ] as const) {
    const probe = scriptOf(
      variables,
      [...assumed, { kind: 'goal', name: `free-domain:${v.qualifiedName}`, term }],
      rows,
    );
    const outcome = await backend.check(probe.text, { timeoutMs, witness: false });
    checks += 1;
    // `unknown` is treated as escaping the bound: the safe direction is to
    // decline the verdict, never to assume a confinement nobody proved.
    if (outcome.status !== 'unsat') return { side, checks };
  }
  return { side: null, checks };
}

/* ─────────────────────── the witness re-evaluation gate ──────────────────── */

/**
 * Substitute a SAT witness back through the tool's own evaluator, before it is
 * printed.
 *
 * TWO GATES, and the second is the one with independent teeth. The first
 * re-evaluates the relation with each variable read exactly as the ENCODER read
 * it (its own scale, its own factor), which catches a term built wrong — a
 * flipped comparison, a mis-parenthesised product, a numeral that is not the
 * number the tool holds. The second applies only when nothing was freed, and it
 * asks the NUMERIC SURFACE: with every feature at its model value, a
 * counterexample must be a `violated` reading of `checkConstraints`. That is a
 * different implementation reached through a different path, and it is the
 * comparison the differential gate of §5 is built on.
 *
 * Note the limit this gate has, exposed by the `cruisePower = -1 W` case:
 * re-evaluation confirms ARITHMETIC, not physical admissibility. That is why
 * the two-sided rule above is a separate and blocking check.
 */
function confirm(
  model: Model,
  row: EncodedRow,
  /** The witness's point: z3's model COMPLETED ({@link rereadPoint}), never only what is printed. */
  values: PointValues,
  input: JudgeInput,
  /** Did THIS proof release anything? Not the run — this obligation's context. */
  anyFreed: boolean,
): { ok: true } | { ok: false; why: string } {
  const node = row.row.node;
  if (node === null) return { ok: false, why: 'the relation has no readable body to re-evaluate' };

  // The witness is exact — z3's rationals — and so is the re-read
  // (`rereadRelation` of ../exact): the solver read the model in the decimals
  // the author wrote (`numeral` in ../smt/encode), so `3.0 [ft]` is exactly
  // `0.9144 [m]` there and 0.9144000000000001 in binary64, and the re-read
  // compares the decimals too, as the validation surface decides a tie. The
  // second gate below still has to find the relation violated.
  const reread = rereadRelation(node, row.vars, values);
  if (!('value' in reread)) {
    return {
      ok: false,
      why: reread.tie
        ? `the tool’s own evaluator cannot decide the relation at the witness: ${tieSentence(reread.tie)}`
        : 'the tool’s own evaluator could not read the relation at the witness',
    };
  }
  if (reread.value !== false) {
    return {
      ok: false,
      why: `the tool’s own evaluator makes the relation ${String(reread.value)} at the witness, not false`,
    };
  }

  // The second gate, and the independent one: with nothing in THIS proof
  // released, the witness can only be the model's own values, so the numeric
  // surface must read the relation as violated there. A different
  // implementation, reached through a different path — which is what makes it
  // worth asking.
  if (!anyFreed) {
    const check = input.checks.get(row.row.element.id);
    if (check?.result !== 'violated') {
      return {
        ok: false,
        why:
          'with nothing freed the witness must be the model’s own values, and the check ' +
          `reads this relation as \`${check?.result ?? 'not gathered'}\` there` +
          (check?.message ? ` (${check.message})` : ''),
      };
    }
    // …AND IT HAS TO HAVE READ THE SAME FEATURES. A `violated` over a
    // different feature confirms nothing about this one: `x <= 5.0` in a P
    // whose own `x` has no value was "violated" on the numeric surface because
    // its scope gave the bare `x` to a nested part's `x = 7.0`, and the solver's
    // counterexample over P's `x` was printed refuted, exit 1, on that reading.
    const other = readElsewhere(model, row.row, input.scopes);
    if (other) {
      return {
        ok: false,
        why:
          `the check reads \`${other.path}\` as ${other.check} where this relation names ` +
          `${other.encoder}, so its \`violated\` is a reading of a different feature`,
      };
    }
  }

  // The same-point gate (F5): where the check read a name per instance, the
  // witness this independent evaluator answered for it must be the check's own
  // point — the same symbol, and the same value exactly. A witness that is
  // another point confirms nothing about this relation. Where a value was
  // released it is another point by design, and so is all that reads it.
  const checkReads = anyFreed ? undefined : input.checks.get(row.row.element.id)?.reads;
  const isReadElsewhere = row.row.instance?.sameAs !== undefined;
  if (checkReads && checkReads.length > 0) {
    for (const v of row.row.vars) {
      if (!v.instance) continue;
      const read = checkReads.find((x) => x.path === v.path);
      if (!read) {
        return { ok: false, why: `the check reads no value at \`${v.path}\`` };
      }
      // A row the check has in another place that reads the same has the symbols of that one: the value tells.
      if (read.symbol !== v.qualifiedName && !(isReadElsewhere && read.exact !== undefined)) {
        return {
          ok: false,
          why: `the witness is not the model's point at \`${v.path}\` (${v.qualifiedName} vs ${read.symbol})`,
        };
      }
      if (read.exact !== undefined) {
        // A unit-aware read (`read.si`) is SI: the witness is read the way the encoder reads it. Every
        // other read is in the stored magnitude, or in the unit the filled feature declares (`read.unit`,
        // a value a binding carried in), which is the unit the witness is in: compared as it is.
        const stored = values.exact?.get(v.qualifiedName);
        const scale = row.vars.find((x) => x.qualifiedName === v.qualifiedName);
        const witness =
          stored === undefined || !read.si ? stored : scale !== undefined ? affineRational(stored, scale) : undefined;
        const witnessText = witness !== undefined ? `${witness.num}/${witness.den}` : undefined;
        if (witnessText !== read.exact) {
          return {
            ok: false,
            why: `the witness is not the model's point at \`${v.path}\` (${witnessText ?? 'no exact value'} vs ${read.exact})`,
          };
        }
      }
    }
  }
  return { ok: true };
}

/**
 * A name of the relation the numeric surface resolves to a DIFFERENT feature
 * from the one the encoder read, or `undefined` where the two agree (or the
 * surface resolves it through an equation, by the name alone). The surface's
 * scope is the relation's owner first, then the relation itself — the order
 * its constraint check reads them in.
 */
function readElsewhere(
  model: Model,
  row: Obligation,
  scopes: Map<ElementId, Map<string, ElementId>>,
): { path: string; encoder: string; check: string } | undefined {
  const el = model.get(row.element.id);
  if (!el) return undefined;
  const scope = (id: ElementId): Map<string, ElementId> => {
    let ids = scopes.get(id);
    if (!ids) {
      ids = featureIdsFor(model, id);
      scopes.set(id, ids);
    }
    return ids;
  };
  const names = scopesOf(el).map(scope).reduce((outer, inner) => mergeMaps(outer, inner), new Map<string, ElementId>());
  for (const v of row.vars) {
    if (v.symbol !== undefined) continue;
    const id = names.get(v.path);
    if (id !== undefined && id !== v.featureId && !copyReadIn(model, v, id)) {
      return { path: v.path, encoder: v.qualifiedName, check: model.qualifiedName(id) };
    }
  }
  return undefined;
}

/**
 * Is the encoder's feature for the dotted path `v` a redefinition that states
 * nothing — the implicit end copy `bind w = q.s` makes of P's `s` — whose
 * value is `id`'s, read in the copy's own owner? Then the two read one
 * feature: the surface reads `q.s` as P's `s` in q, and the encoder by the
 * copy's own symbol, `D1::q::s` (E9: D1 `gDerF`, C1 `gF`).
 */
function copyReadIn(model: Model, v: ContractVariable, id: ElementId): boolean {
  const copy = model.get(v.featureId);
  if (!copy || copy.ownerId == null || !v.path.includes('.')) return false;
  const read = sharedDefinitions(model).redefinedValueOf(copy);
  return read !== undefined && read.target.id === id && read.at === copy.ownerId;
}

/** What {@link quantities} gives. */
interface Sides {
  lhsSI?: number;
  rhsSI?: number;
  exactSides?: readonly [string, string];
  dimension?: string;
}

/** The two SI magnitudes and the dimension, when the unit-aware evaluator has them. */
function quantities(
  model: Model,
  row: Obligation,
  memo: DerivationMemo = new Map(),
  check?: ConstraintCheck,
): Sides {
  // A value a binding carried in was compared as the quantity it is: those are the sides.
  if (check?.sides) return check.sides;
  // A path two asserted equations give two values has none (`readsContradictedDefinition`): the evaluators'
  // first equation written is no point of the model's, and its sides were 100 vs 100 in one order, 120 vs 100 in
  // the other.
  if (row.vars.some((v) => readsContradictedDefinition(model, v.featureId))) return {};
  const el = rowElement(model, row);
  if (!el) return {};
  const q = evaluateConstraintQuantityDetailed(model, el, {
    memo,
    instances: true,
    ...(row.instance?.path !== undefined ? { instance: row.instance.path } : {}),
  });
  return {
    ...(q.lhsSI !== undefined ? { lhsSI: q.lhsSI } : {}),
    ...(q.rhsSI !== undefined ? { rhsSI: q.rhsSI } : {}),
    ...(q.exactSides !== undefined ? { exactSides: q.exactSides } : {}),
    ...(q.dimension !== undefined ? { dimension: dimToString(q.dimension) } : {}),
  };
}
