/**
 * Model-level evaluation: build value scopes from a model's feature tree,
 * evaluate feature values, and check constraint/requirement satisfaction.
 *
 *  - {@link scopeFor} — a resolver mapping feature names and dotted feature
 *    chains (from a context's effective features and their typed sub-features)
 *    to their known literal values.
 *  - {@link evaluateFeatureValue} — evaluate a feature's `attrs.value` /
 *    `attrs.expression` against its owner scope.
 *  - {@link checkConstraints} — parse and evaluate every ConstraintUsage /
 *    RequirementUsage that carries a boolean expression, classifying each as
 *    satisfied / violated / unknown, and reading one that names a valueless
 *    measure through the features that specialise it, once per context.
 */

import { stringValue } from '@core/strings';
import { valuesInDispute } from './disputed-values';
import { propagatedValue } from './connectors';
import { heldBack, isPackage, usagesDownTo } from './connected-ends';
import { named } from './one-thing';
import { unreadHere, pathValuesNested, writtenModel } from './path-values';
import { whyLeftOpen } from './value-flows';
import { shownOf, unreadCall } from './calculation-calls';
import { scopesOf } from './constraint-generals';
import { drain, type ElementId, type ElementRecord, type Model, type Steps, isDefinition, isUsage } from '@core/index';
import {
  DefiningEquations,
  GUARD_CONTACT,
  assertConjuncts,
  conjunctsOf,
  equationRecord,
  equationText,
  MAX_DERIVATION_DEPTH,
  nestsWithoutEnd,
  chooseDefinition,
  definedSide,
  definingEquationFor,
  definitionKey,
  definitionsInFlight,
  instanceKey,
  clashSentence,
  contradictionSentence,
  bindingEndPath,
  bindingHolder,
  boundAboveSentence,
  boundClashOf,
  boundHereSentence,
  boundPartnerSafe,
  boundSourceIn,
  defaultGivesWay,
  defaultGivesWayIn,
  defaultGivesWayTo,
  typedAssertHolding,
  typedAssertNames,
  bindsDifferingWrittenValues,
  bindsUndecidedWrittenValues,
  defaultStandsIn,
  standsAgainstAssertsIn,
  assertDefinitionIn,
  enclosingAssertOn,
  statesStandingValue,
  equatedPartsFailed,
  connectionRefusal,
  endOn,
  equatedPartsRefusal,
  headStandsAgainstAbove,
  nameAtInstance,
  contradictedDefinitionConflict,
  contradictedDefinitionRefusal,
  contradictedDefinitionRefusalOf,
  contradictedDefinitions,
  contradictedSideReadsAnother,
  type ContradictedDefinition,
  failedReadingSentence,
  hasUndecidedPartners,
  joinedTo,
  hasUserBindings,
  headBindingConflicts,
  headBindingSentence,
  readsPerInstance,
  readingContextsOf,
  subsettingRereadsOf,
  type SubsettingReread,
  heldPastCapSentence,
  hiddenReadSentence,
  instanceGroups,
  lookupsHold,
  lookupsOf,
  lookupsWhile,
  pastCapOf,
  rebaseInstance,
  recordingLookups,
  replayLookups,
  spellsInstance,
  undecidedPartnerOf,
  type InstanceGroup,
  type ReadClause,
  type InstanceLookup,
  hasStatedValue,
  isAsserted,
  isBindingConnector,
  isCalculationValue,
  mergeContact,
  namesDefinedBy,
  valueSourceOf,
  relationNamesOf,
  standingDefaultSentence,
  replaceableDefaults,
  writesStandingDefault,
  bindingEndsOf,
  isCall,
  isDerivedValue,
  returnTo,
  shadowedEquation,
  shadowedNamesOf,
  shadowedSentence,
  respelledIn,
  sharedDefinitions,
  statedValueOf,
  usageOwnedRefusal,
  type BoundSource,
  type Contact,
  type DefiningEquation,
  type InFlight,
  type InstanceAbstention,
  type NameClash,
  readsContradictedDefinition,
} from './defining-equation';
import { anyHiddenByName, effectiveFeatures, effectiveNameOf, effectiveQualifiedName, generalizationsOf, redefinedClosure, satisfyNameOf } from './inheritance';
import { compareRationals, evaluateDecided, identicallyEqual, provenNonzero, statedRational, tieSentence, withinTolerance, type ExactScope, type Rational } from './exact';
import { evaluate, exprRef, exprRefusal, parseExpr, refText, type EvalResult, type ExprNode } from './expr';
import { resolveFullName } from './bind';
import {
  NO_MARKERS,
  bareLiteralRefusal,
  derivedBareLiteral,
  derivedOperand,
  namesReadIn,
  absoluteOperandFault,
  offsetFaultIn,
  foreignAmountOf,
  foreignNames,
  foreignUnitFault,
  mixedUnitsFault,
  isCoherent,
  storedAs,
  writtenIn,
  convertedNumber,
  type Stored,
  operandRefusal,
  parseRelationBody,
  relationVarsOf,
  unitsOfDimension,
  lexicalPackageOf,
  typedAssertRefusal,
  valueFaultOf,
  type MarkerDimensions,
  hasNameApart,
  lowerQualifiedBody,
  lowerQualifiedLiterals,
} from './relations';
import { DIMENSIONLESS, dimEqual, dimToString, resolveUnit, type Dimension } from './units';
import {
  boundDerivation,
  boundTo,
  boundSourceQuantity,
  declaredFacetsOf,
  definedAgainstBoundAt,
  readsStated,
  statedAgainstBoundAt,
  definitionDerivation,
  describeReason,
  equationDerivation,
  siValue,
  unitRefsIn,
  dimensionClaimDetail,
  dimensionalFacets,
  evaluateConstraintQuantityDetailed,
  sidesAgreeInDimension,
  quantityOf,
  evaluateQuantity,
  isRefusalReason,
  quantityAtInstance,
  quantityIn,
  valueDerivation,
  quantityKindOf,
  quantityRefsIn,
  refusalSentence,
  siExact,
  type ConstraintQuantityOptions,
  type ConstraintQuantityResult,
  type DerivationMemo,
  type FeatureDerivation,
  type Quantity,
} from './units-eval';

/** A resolver from a (possibly dotted) name to a known value, or `undefined`. */
export type Scope = (name: string) => unknown;

/**
 * Build a value {@link Scope} for `contextId`. The scope maps every feature
 * reachable from the context (its effective features and, recursively, the
 * effective features of each feature's declared types) to its known literal
 * value — under both its dotted chain (`subject.mass`) and, as a convenience,
 * its bare name (`mass`, first occurrence wins).
 *
 * The scope is one evaluation pass ({@link ScalarPass}): what its lookups
 * settle, it keeps for the lookups after them, and for no other scope.
 */
export function scopeFor(model: Model, contextId: ElementId): Scope {
  return scopeWith(model, contextId, newPass(model));
}

/**
 * One scalar evaluation pass — one {@link checkConstraints} sweep, one
 * {@link evaluateFeatureValue}, one {@link scopeFor} scope — and what it has
 * settled. A feature's value is derived through its OWN owner scope, and a
 * defining equation through its context's, so without a memo every lookup
 * re-derived its operands along every reference PATH: a fan-out of equations
 * (`f_i == f_{i-1} + f_{i-2}`) took 47 s at 22 links, and checkConstraints on
 * a 200-link loop 105 s. A pass never outlives its caller — the app re-checks
 * the model on every edit, and a cache that survived one would answer for a
 * model that no longer exists.
 *
 * An answer is settled only when it is a fact about the model: one that met
 * the derivation stack ({@link Contact} — a loop, an equation read back, a
 * depth limit) depends on what else was being derived when it was asked, and
 * is derived again where it is asked again.
 */
interface ScalarPass {
  model: Model;
  /** Settled answers: a value expression's by its feature id, a definition's by {@link definitionKey}. */
  answers: Map<string, ScalarAnswer>;
  /**
   * The lookups each settled answer keyed on an instance was worked out with
   * ({@link lookupsWhile}), said again where the answer is taken from
   * {@link answers} ({@link replayLookups}).
   */
  asked: Map<string, readonly InstanceLookup[]>;
  inFlight: InFlight;
  /** The defining equations and the names of every scope the pass reads ({@link DefiningEquations.scope}). */
  definitions: DefiningEquations;
  /** The unit-aware derivations of the same pass. */
  memo: DerivationMemo;
  /** The names of the model's derived values ({@link derivedNames}), built on first use. */
  calculations?: Set<string>;
  /** {@link derivedElsewhere}'s answer per relation, reading context and name (`null` for none), built on first use. */
  elsewhere?: Map<string, ElementRecord | null>;
  /**
   * The instance symbols this pass reads where each is stated, though a
   * binding joins it to a value the two may not share (A.5's undecided pair,
   * `statedAgainstBoundIn`; an asserted equation's, `definedAgainstBoundIn`):
   * the two ends of the one binding whose own row it judges at its two values
   * as written ({@link bindingConflicts}). Every other value is read as the
   * check reads it. Its memo says so to the unit-aware twin.
   */
  stated?: ReadonlySet<string>;
}

function newPass(model: Model): ScalarPass {
  return {
    model,
    answers: new Map(),
    asked: new Map(),
    inFlight: new Map(),
    definitions: sharedDefinitions(model),
    memo: new Map(),
  };
}

/** A pass that reads the values at the instance symbols `symbols` where each is stated ({@link ScalarPass.stated}). */
function statedPass(model: Model, symbols: ReadonlySet<string>): ScalarPass {
  const memo: DerivationMemo = new Map();
  memo.stated = symbols;
  return { ...newPass(model), memo, stated: symbols };
}

/** What the scalar scope answers for one feature. */
interface ScalarAnswer {
  value: unknown;
  /**
   * A number's exact reading: the decimals written, carried through exact
   * arithmetic (`evaluateDecided` of ./exact) — what a comparison over it is
   * decided by. Absent where it has none.
   */
  exact?: Rational;
  /**
   * How many defining equations it reads through, nested — itself included
   * when it is one — as the unit-aware derivation counts them.
   */
  depth: number;
  /** How it met the derivation stack, when it did: it is then never settled. */
  contact?: Contact;
  /** With no value: how its lack of one met the stack (the `cause` {@link chooseDefinition} reads). */
  cause?: Contact;
  /**
   * True when it has no value because its defining equations nest more than
   * {@link MAX_DERIVATION_DEPTH} deep: the cap the unit-aware derivation
   * answers `depth` at. The scalar path used to read on past it, so a chain
   * the unit-aware path refused was still compared — as a raw number.
   */
  deep?: boolean;
  /**
   * Why a per-instance reading abstained (A.9), when the answer came from the
   * fallback ({@link valueBoundInInstance}): the kind and the sentence. A
   * decided answer is never replaced by an abstention, and an abstention is
   * never replaced by another — the first one wins.
   */
  abstention?: { kind: InstanceAbstention; sentence: string };
  /**
   * The binding the answer read the value through (F5), when it came from
   * {@link valueBoundInInstance}: the connectors joining the component and the
   * valued member that supplied the value. Propagated up a derivation, so the
   * relation's own answer carries the source its value came from.
   */
  via?: { bindingIds: readonly ElementId[]; source: string; sourceSymbol: string; root: ElementId; sourceValue?: number | boolean | string; sourceUnit?: string };
  /**
   * The value {@link valueBoundInInstance} read through a binding, as the
   * quantity it is, where its source carries a unit (A.2.2) — for the
   * unit-aware reading of a body that reads this name, which reads no binding
   * at a body's own names ({@link carriedVerdict}). Set on that answer alone,
   * never propagated: a value derived from it is no such quantity.
   */
  carried?: Carried;
  /**
   * Where a value read through a binding is not in the unit the feature it
   * fills declares — the source's quantity has another dimension, a unit no
   * conversion reads, or no reading in units at all — the sentence saying so.
   * Propagated up a derivation (first wins): the scalar number is no reading
   * of the feature a raw comparison could stand on.
   */
  unconverted?: string;
  /**
   * What {@link value} is an amount of as it is written: the unit of the statement this reading took the number from, or of those it was
   * worked out from. What stands beside the name is judged by it ({@link mixedUnitsFault}), and by no second search for the name: one
   * that looked in the scope of the relation alone found no unit for `car.stop` read from a requirement, and called 5 [km] at most 100.
   * `null` is a plain number, read in coherent SI where its feature is a quantity; absent, the reading does not say.
   */
  unit?: Stored | null;
}

/** {@link ScalarAnswer.carried}: the quantity a binding carries into one instance, and where. */
interface Carried {
  quantity: Quantity;
  /** Set where the scalar value is the quantity read in the unit the filled feature declares: that unit. */
  unit?: string;
  /** The name read, as the body wrote it, and the instance it was read in. */
  name: string;
  instance: string;
}

const NO_ANSWER: ScalarAnswer = { value: undefined, depth: 0 };

/**
 * What a derivation's scope met: the deepest nest of definitions under what it
 * read, its contact, and the contact of the inputs that had no value.
 */
interface ScalarReads {
  depth: number;
  contact?: Contact;
  cause?: Contact;
  deep?: boolean;
  abstention?: { kind: InstanceAbstention; sentence: string };
  via?: { bindingIds: readonly ElementId[]; source: string; sourceSymbol: string; root: ElementId; sourceValue?: number | boolean | string; sourceUnit?: string };
  unconverted?: string;
}

function note(reads: ScalarReads, a: ScalarAnswer): void {
  reads.depth = Math.max(reads.depth, a.depth);
  reads.contact = mergeContact(reads.contact, a.contact);
  if (a.value === undefined) reads.cause = mergeContact(reads.cause, a.cause);
  if (a.deep) reads.deep = true;
  if (reads.abstention === undefined && a.abstention !== undefined) reads.abstention = a.abstention;
  if (reads.via === undefined && a.via !== undefined) reads.via = a.via;
  if (reads.unconverted === undefined && a.unconverted !== undefined) reads.unconverted = a.unconverted;
}

/** The answer of a value expression (or of anything that reads definitions without being one) over `reads`. */
function settled(value: unknown, reads: ScalarReads, exact?: Rational, unit?: Stored | null): ScalarAnswer {
  return {
    value,
    ...(unit !== undefined && value !== undefined ? { unit } : {}),
    ...(exact !== undefined && typeof value === 'number' ? { exact } : {}),
    depth: reads.depth,
    ...(reads.contact ? { contact: reads.contact } : {}),
    ...(value === undefined && reads.cause ? { cause: reads.cause } : {}),
    ...(value === undefined && reads.deep ? { deep: true } : {}),
    ...(reads.abstention ? { abstention: reads.abstention } : {}),
    ...(reads.via ? { via: reads.via } : {}),
    ...(reads.unconverted ? { unconverted: reads.unconverted } : {}),
  };
}

/** No value, because the derivation came back to a feature in flight: `contact` is also the cause. */
function cameBackTo(contact: Contact): ScalarAnswer {
  return { ...NO_ANSWER, contact, cause: contact };
}

/**
 * A scope whose lookups are LAZY: names map to feature ids, and a feature's
 * value is computed on demand — through its OWN owner scope when it is an
 * expression — with the pass's stack guarding against a derivation cycle.
 * Given `reads`, it is a derivation's scope, and records what its lookups met.
 *
 * The previous scope stored values eagerly via a scope-less literal evaluation,
 * so an expression-valued attribute (`enduranceMin = capacity / power * 60.0`)
 * evaluated to unknown and was silently OMITTED from the scope: a constraint
 * that referenced it reported "a referenced value is unknown" while the solver
 * computed it fine. `evaluateFeatureValue` already did the right thing; it was
 * never consulted from here.
 */
function scopeWith(
  model: Model,
  contextId: ElementId,
  pass: ScalarPass,
  reads?: ScalarReads,
  inst?: string,
): Scope {
  return (name: string) => {
    const a = answerFor(model, contextId, name, pass, inst);
    if (a && reads) note(reads, a);
    return a?.value;
  };
}

/**
 * {@link scopeWith}, with the exact reading of each number it answers
 * ({@link ScalarAnswer.exact}) beside it: the answer a name's value came
 * from is the one its exact reading is taken from, asked once.
 */
function decidedScopeWith(
  model: Model,
  contextId: ElementId,
  pass: ScalarPass,
  reads?: ScalarReads,
  inst?: string,
): { value: Scope; exact: ExactScope; unit: (name: string) => Stored | undefined } {
  const answered = new Map<string, ScalarAnswer | undefined>();
  const answer = (name: string): ScalarAnswer | undefined => {
    if (answered.has(name)) return answered.get(name);
    const a = answerFor(model, contextId, name, pass, inst);
    answered.set(name, a);
    if (a && reads) note(reads, a);
    return a;
  };
  return { value: (name) => answer(name)?.value, exact: (name) => answer(name)?.exact, unit: (name) => answer(name)?.unit ?? undefined };
}

/**
 * The scope's answer for `name` in `contextId`: a stated value first — read
 * in the context that changes what it reads, where one does
 * ({@link DefiningEquations.readAt}) — then the equation that fixes it. With
 * an `inst`, the value is read in that instance (A.2): a name the scope maps
 * to a feature is read at the instance rebased from the one the walk found
 * ({@link rebaseInstance}), and a name today's reading finds no value for is
 * read through its binding ({@link valueBoundInInstance}).
 */
function answerFor(
  model: Model,
  contextId: ElementId,
  name: string,
  pass: ScalarPass,
  inst?: string,
): ScalarAnswer | undefined {
  // A name the context declares anew without `:>>` beside the feature a general's body names by it (g8, G8A, G8C:
  // `hidden`) reads neither, wherever the value would come from: a general's body re-read there by name meets the
  // context's feature, and by identity the general's. Nor does a name a binding joins to one, whichever member of
  // the binding's component the reading reaches first.
  const along = pass.definitions.clashAlong(contextId, name);
  const hidden =
    along?.clash.hidden !== undefined
      ? along
      : anyHiddenByName(model)
        ? boundClashOf(model, contextId, name, (c) => c.hidden !== undefined)
        : undefined;
  if (hidden !== undefined) {
    return { value: undefined, depth: 0, abstention: { kind: 'two-values', sentence: `${name} has no value: ${clashSentence(model, hidden.contextId, hidden.clash)}` } };
  }
  // An asserted equation of an element enclosing the instance defines the
  // value there (H5's enclosing rule): read it. Any other enclosing assert
  // constrains the value (A.2.4): abstain, never read it — one of an instance
  // enclosing `inst` too, where the context is read for an instance not its
  // own (a group row, A-H1). An assert that names the very path read, over a feature that states a value
  // (`statesStandingValue`), is checked against that value and does not abstain.
  if (inst !== undefined) {
    const den = pass.definitions.denote(contextId).get(name);
    if (den) {
      const ownName = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : name;
      const instance = rebaseInstance(pass.definitions, contextId, inst, den.instance);
      let ea: ReturnType<typeof enclosingAssertOn>;
      try {
        const defined = assertDefinitionIn(model, den.feature, instance);
        if (defined !== undefined) return assertedAnswer(model, contextId, den.feature, ownName, instance, defined, pass);
        ea = enclosingAssertOn(model, contextId, den.enclosing, name, inst);
        // An assert naming the very path read cannot change a value the feature states (a `default` stands, as `=`
        // does): it is read, and the assert is checked against it.
        if (ea?.exact === true && statesStandingValue(model, den.feature, instance)) ea = undefined;
      } catch (e) {
        // A.2.9: the walk's throw is this read's abstention, never the check's.
        return failedReading(ownName, instance, e);
      }
      if (ea) {
        const where = effectiveQualifiedName(model, ea.frame);
        // A solver finds the number a binding carries all the same, so what that number is an amount of is said here too.
        const unit = valueBoundInInstance(model, contextId, name, pass, inst)?.unit;
        return {
          value: undefined,
          depth: 0,
          ...(unit ? { unit } : {}),
          abstention: {
            kind: 'enclosing-assert',
            sentence:
              `${ownName} is not read in ${instance}: ${where}'s asserted \`${ea.expr}\` constrains it there, ` +
              'and this tool does not read a value an enclosing assert constrains',
          },
        };
      }
    }
  }
  // A feature its element's asserted equation defines, which a binding joins
  // where it is read to a value written with `=` the equation does not give
  // it, is not read (`definedAgainstBoundIn`), read per instance or not.
  const against = definedAgainstHere(model, contextId, name, pass, inst);
  if (against !== undefined) return against;
  const id = idsIn(pass, contextId).get(name);
  let answer: ScalarAnswer | undefined;
  if (id !== undefined) {
    const at = pass.definitions.readAt(contextId, name);
    const child =
      inst !== undefined
        ? rebaseInstance(
            pass.definitions,
            contextId,
            inst,
            pass.definitions.denote(contextId).get(name)?.instance ?? pass.definitions.instanceNameOf(contextId),
          )
        : undefined;
    answer = valueOfFeature(model, id, pass, at, child);
    // A feature the scope resolves a bare name to may state nothing and be
    // fixed by an asserted equation the context inherits through a
    // redefinition the reading masks (the implicit end copy of a binding,
    // `assert-min`/`G340`): read the equation's value, never replacing a
    // decided answer (A.2.1).
    if (answer.value === undefined) {
      answer = valueDefinedByEquation(model, contextId, name, pass) ?? valueThroughChain(model, contextId, name, pass) ?? answer;
    }
  } else {
    answer =
      valueDefinedByEquation(model, contextId, name, pass) ??
      valueBoundTo(model, contextId, name, pass) ??
      valueThroughChain(model, contextId, name, pass);
    // A name only an OWNING namespace of the context declares is read where it
    // is declared only when it is one value in every instance of that owner
    // (E3, {@link DefiningEquations.lexicalRefusal}): where an instance gives
    // it another, the read abstains, saying which — a value that differs per
    // instance (`two-values`), not an instance left unread.
    const lexical = answer === undefined ? pass.definitions.lexicalRefusal(contextId, name) : undefined;
    if (lexical !== undefined) return { value: undefined, depth: 0, abstention: { kind: 'two-values', sentence: lexical } };
    // A dotted path to a package's usage (`q2.p.x` in q1's body) is read in the package, as every surface reads it
    // (`lexicalPackageOf` of ./relations): one feature, not one per instance of the context.
    const pkg = answer === undefined ? lexicalPackageOf(model, contextId, name, inst) : undefined;
    if (pkg !== undefined) return answerFor(model, pkg, name, pass, inst === undefined ? undefined : pass.definitions.instanceNameOf(pkg));
  }
  // A decided answer is never replaced. Only a valueless one is read through
  // the binding the name meets in the instance (A.2.1) — never one two values
  // the context inherits under the name leave valueless ({@link
  // DefiningEquations.clash}): the binding reaches one of them, and its
  // partner's value is no value the name has there. H2's Q2's p, typed P2,
  // inherits P2's `extra = 9.5` and the end copy of Q's `bind p.extra = X`
  // under `extra`; read through the binding, it was X's default of 0.
  if (answer?.value !== undefined || inst === undefined) return answer;
  if (pass.definitions.clashedIn(contextId, name)) return answer;
  return valueBoundInInstance(model, contextId, name, pass, inst) ?? answer;
}

/**
 * `definedAgainstBoundIn` for a name read in `contextId` — at the instance
 * `inst` rebases it to, else at the one the context's own reading denotes —
 * as the abstention, or `undefined`: none at a symbol the pass reads where it
 * is stated ({@link ScalarPass.stated}). A throw is the read's (A.2.9).
 */
function definedAgainstHere(
  model: Model,
  contextId: ElementId,
  name: string,
  pass: ScalarPass,
  inst?: string,
): ScalarAnswer | undefined {
  const den = pass.definitions.denote(contextId).get(name);
  if (!den) return undefined;
  const ownName = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : name;
  const instance = inst !== undefined ? rebaseInstance(pass.definitions, contextId, inst, den.instance) : den.instance;
  if (readsStated(pass.stated, instance, ownName)) return undefined;
  let found: ReturnType<typeof definedAgainstBoundAt>;
  try {
    found = definedAgainstBoundAt(model, den.feature, instance, ownName);
  } catch (e) {
    return failedReading(ownName, instance, e);
  }
  return found === undefined ? undefined : { value: undefined, depth: 0, abstention: { kind: 'two-values', sentence: found.sentence } };
}

/**
 * The value an asserted equation of an element enclosing `instance` gives the
 * feature read there ({@link assertDefinitionIn}): q1's `assert constraint {
 * p.x == 50.0 }` makes q1's p's x 50 over P's `x default = 2.0`, as a binding
 * would (H5, plan J decision 14) — a definition read in the frame, over the
 * frame's own names: `p.x == M` is q1's M there, read as q1's own relations
 * read it. A constant is read as a definition is, under a key of the
 * instance's own. Abstains where the equations give two values, where one
 * sets it equal to another `default` (both give way, U7), and where an
 * equation over names is written in a frame whose element is not the
 * instance's own (it would read that element's names, not the instance's), or
 * reads a `[unit]` literal beside them. No such equation is found since
 * decision 14 was amended (2026-10-22): no assertion replaces a `default`
 * ({@link replaceableDefaults}), the enclosing rule files none, and this reads
 * nothing.
 */
function assertedAnswer(
  model: Model,
  contextId: ElementId,
  feature: ElementRecord,
  name: string,
  instance: string,
  defined: NonNullable<ReturnType<typeof assertDefinitionIn>>,
  pass: ScalarPass,
): ScalarAnswer {
  const abstain = (kind: 'two-values' | 'enclosing-assert', sentence: string): ScalarAnswer => ({
    value: undefined,
    depth: 0,
    abstention: { kind, sentence: `${name} is not read in ${instance}: ${sentence}` },
  });
  if ('abstain' in defined) {
    return defined.abstain === 'two-values'
      ? abstain('two-values', 'the asserted equations of the elements enclosing it give it two values')
      : abstain(
          'enclosing-assert',
          `${effectiveQualifiedName(model, defined.owner)}'s asserted equation sets it equal to another \`default\`: both give way, so it has no value`,
        );
  }
  const flight = instanceKey(feature.id, instance);
  if (defined.constant) return defineScalar(model, contextId, feature, defined.path, [defined.equation], pass, flight);
  const { frame, equation } = defined;
  if (equation.literals.size > 0 || pass.definitions.instanceNameOf(frame.reader) !== frame.instance) {
    return abstain(
      'enclosing-assert',
      `${effectiveQualifiedName(model, defined.owner)}'s asserted equation defines it there from other values, ` +
        `and this tool reads them only in ${effectiveQualifiedName(model, frame.reader)}'s own instance, without a unit literal`,
    );
  }
  if (pass.inFlight.has(flight)) return cameBackTo(returnTo(pass.inFlight, flight));
  const reads: ScalarReads = { depth: 0 };
  pass.inFlight.set(flight, undefined);
  try {
    const scope = decidedScopeWith(model, frame.reader, pass, reads, frame.instance);
    const r = evaluateDecided(equation.definition, scope.value, scope.exact);
    const value = 'value' in r && (typeof r.value === 'number' || typeof r.value === 'boolean') ? r.value : undefined;
    return settled(value, reads, 'value' in r && typeof value === 'number' ? r.exact : undefined, writtenIn(equation.definition, scope.unit) ?? null);
  } catch {
    return { ...NO_ANSWER, contact: mergeContact(reads.contact, GUARD_CONTACT) };
  } finally {
    pass.inFlight.delete(flight);
  }
}

/**
 * The value the asserted definition of the feature a dotted chain ends at
 * gives it, read where that definition is written — when the chain reads the
 * feature its type declares and changes nothing the definition reads — and
 * else in the usage the chain reads it through, over that usage's names
 * ({@link DefiningEquations.chainDefinition}): `p.e`, over `part p : P` and
 * P's `assert constraint { e == a * b }`, is P's e, and p's own where p
 * redefines `a`. The solver lane solves that feature from that equation; this
 * scope did not read it at all, so every relation over `p.e` was undecided
 * here and decided there. `undefined` for any other name.
 */
function valueThroughChain(model: Model, contextId: ElementId, name: string, pass: ScalarPass): ScalarAnswer | undefined {
  const end = pass.definitions.chainDefinition([contextId], name);
  // A feature that writes a `default` is no feature an asserted equation defines (`writesStandingDefault`).
  if (!end || writesStandingDefault(model, end.feature)) return undefined;
  const own = pass.definitions.nameOf(end.feature)!;
  // Read in the usage that changes what the definition reads: its own value there.
  if (end.at !== end.site) {
    return hiddenDefinition(model, end.site, end.at, own, pass) ?? defineIn(model, end.at, end.feature, own, pass.definitions.of(end.site, own), pass, true);
  }
  return valueDefinedByEquation(model, end.site, own, pass);
}

/**
 * The abstention of `name`'s asserted definition, written in `site`, re-read in `at` where `at` declares a name it
 * reads anew without `:>>` (G8A's `K == L`, read in P2: {@link hiddenReadSentence}), or `undefined`: by name the
 * equation reads `at`'s feature, by identity `site`'s, and this tool does not read which.
 */
function hiddenDefinition(model: Model, site: ElementId, at: ElementId, name: string, pass: ScalarPass): ScalarAnswer | undefined {
  for (const eq of pass.definitions.of(site, name)) {
    const text = equationText(eq).trim();
    const hidden = hiddenReadSentence(model, text, site, at, relationNamesOf(text));
    if (hidden !== undefined) return { value: undefined, depth: 0, abstention: { kind: 'two-values', sentence: `${name} has no value: ${hidden}` } };
  }
  return undefined;
}

/**
 * The value of a feature that states none and has no defining equation, but
 * which a BINDING holds to a derived value ({@link boundDerivation}): `x` in
 * `attribute x; bind x = e;`, read as the quantity `e` derives, in coherent SI.
 * The solver lane always solved it from the binding; this scope did not read
 * it at all. `undefined` for any other name.
 */
function valueBoundTo(model: Model, contextId: ElementId, name: string, pass: ScalarPass): ScalarAnswer | undefined {
  const bound = boundOf(model, contextId, name, pass);
  const d = bound?.derivation;
  if (!d) return undefined;
  const value = d.q ? siValue(d.q) : d.b;
  const exact = d.q ? siExact(d.q) : undefined;
  return value === undefined ? undefined : { value, ...(exact ? { exact } : {}), depth: d.depth ?? 0, unit: inSi(storedAs(model, bound!.feature.id, name, pass.memo)) ?? null };
}

/**
 * The valueless, undefined feature `name` denotes in `contextId`, and the
 * derivation a binding gives it — read where the partner is written, so only
 * where that is the value of every instance `contextId` stands for
 * ({@link boundPartnerSafe}): M2's `load` read in `Q::p` for q's p, whose L
 * is 50, was Q's 1.
 */
function boundOf(
  model: Model,
  contextId: ElementId,
  name: string,
  pass: ScalarPass,
): { feature: ElementRecord; derivation: FeatureDerivation } | undefined {
  if (name.includes('.')) return undefined;
  const feature = pass.definitions.feature(contextId, name);
  // An asserted equation over one that writes a `default` defines nothing: the binding gives it its value.
  if (!feature || (pass.definitions.of(contextId, name).length > 0 && !writesStandingDefault(model, feature))) return undefined;
  if (!boundPartnerSafe(model, contextId, name, feature.id)) return undefined;
  const derivation = boundDerivation(model, feature.id, pass.memo);
  return derivation ? { feature, derivation } : undefined;
}

function idsIn(pass: ScalarPass, contextId: ElementId): ReadonlyMap<string, ElementId> {
  return pass.definitions.scope(contextId, 'value');
}

/**
 * The value of a feature that STATES none but is fixed by an equation beside
 * it: `attribute est; assert constraint { est == a * b / c }` gives `est` the
 * value of the right-hand side. This is the CV-17 shape — an estimate that is
 * arithmetic over the layer's own values rather than a literal — and until
 * now the evaluator did not read it: the constraint reported "a referenced
 * value is unknown", the feature had no value anywhere in the app, and the
 * number it fixes was only ever computed outside the tool.
 *
 * Only a direct feature of `contextId` (a bare name, not a dotted chain), and
 * only an ASSERTED equation owned by the same context whose one side is that
 * bare name: the defining equation of a feature is written where the feature
 * is, and it is a fact the model states, not a check (see {@link isAsserted}).
 * A definition the context INHERITS is read where it is written, when the
 * context changes nothing it reads, and in the context, over its own names,
 * when it does ({@link DefiningEquations.definitionReadIn}).
 * Of several, the one {@link chooseDefinition} picks — the rule the unit-aware
 * derivation reads too. The feature goes on the stack while its other side is
 * evaluated, so `x == y + 1` beside `y == x - 1` answers no value, not a hang;
 * and past {@link MAX_DERIVATION_DEPTH} nested definitions it answers none
 * either (`deep`), as the unit-aware derivation answers `depth` there.
 * `undefined` when no equation may define `name` in `contextId` at all.
 */
function valueDefinedByEquation(
  model: Model,
  contextId: ElementId,
  name: string,
  pass: ScalarPass,
): ScalarAnswer | undefined {
  if (name.includes('.')) return undefined;
  let feature = pass.definitions.feature(contextId, name);
  // A `default` an asserted constraint typed by a definition names gives way to the substituted equation, and a value
  // derived over the feature reads it from the enclosing scope that writes the equation (`m2` over `10.0 - load`,
  // whose `load` reads Q's `L`). The name is lexical there, so the equation is looked up on the owner chain.
  let written = contextId;
  if (!feature) {
    const lexical = pass.definitions.denote(contextId).get(name)?.feature;
    if (lexical !== undefined && typedAssertNames(model, lexical)) {
      for (let cur = model.get(contextId); cur && cur.ownerId != null; cur = model.get(cur.ownerId)) {
        const owner = cur.ownerId;
        if (pass.definitions.of(owner, name).length > 0) {
          feature = lexical;
          written = owner;
          break;
        }
      }
    }
  }
  // Only a feature WITHOUT a value: one that writes a `default`, even one a binding made give way, keeps
  // what the binding gives it, and the assert is checked (decision 14 amended, `writesStandingDefault`).
  if (!feature || writesStandingDefault(model, feature)) return undefined;
  const candidates = pass.definitions.of(contextId, name);
  if (candidates.length === 0) {
    if (written !== contextId) {
      return defineIn(model, written, feature, name, pass.definitions.of(written, name), pass, true);
    }
    const read = pass.definitions.definitionReadIn(contextId, name);
    if (!read) {
      // An enclosing context's asserted equation that defines it by its dotted
      // path (`assert constraint { p.x == 3.0 }` over `part p : P`), read here.
      const reaching = pass.definitions.reachingAssert(contextId, name);
      return reaching ? defineIn(model, contextId, feature, reaching.path, reaching.equations, pass, true) : undefined;
    }
    // Where the context changes what the definition reads, it is read here,
    // over the context's own names: the definition holds of every instance.
    if (read.at !== read.site) {
      return (
        hiddenDefinition(model, read.site, read.at, name, pass) ??
        defineIn(model, read.at, feature, name, pass.definitions.of(read.site, name), pass, true)
      );
    }
    return valueDefinedByEquation(model, read.site, name, pass);
  }
  return defineIn(model, contextId, feature, name, candidates, pass);
}

/**
 * The value `candidates` — asserted equations that may define `feature` — give
 * it, read in `contextId`. `instance` marks a definition written elsewhere and
 * read here, for this context's own value of the feature: it is in flight
 * under a key of its own ({@link instanceKey}), apart from the value the
 * feature has where the definition is written.
 */
function defineIn(
  model: Model,
  contextId: ElementId,
  feature: ElementRecord,
  name: string,
  candidates: readonly DefiningEquation[],
  pass: ScalarPass,
  instance = false,
): ScalarAnswer {
  if (candidates.length === 0) return NO_ANSWER;
  // A `default` an asserted equation sets equal to another `default` gives way
  // with it (U7): it has no value, and that equation derives it none.
  const partner = undecidedPartnerOf(model, feature);
  if (partner !== undefined) return partnerAnswer(model, feature, partner, pass);
  const flight = instance ? instanceKey(feature.id, contextId) : feature.id;
  if (pass.inFlight.has(flight)) return cameBackTo(returnTo(pass.inFlight, flight));
  const key = definitionKey(feature.id, contextId);
  const hit = pass.answers.get(key);
  if (hit) return hit;
  const answer = defineScalar(model, contextId, feature, name, candidates, pass, flight);
  if (!answer.contact) pass.answers.set(key, answer);
  return answer;
}

/** {@link undecidedPartnerOf}'s abstention, in {@link assertedAnswer}'s words for the other side. */
function partnerAnswer(model: Model, feature: ElementRecord, owner: ElementId, pass: ScalarPass): ScalarAnswer {
  return {
    value: undefined,
    depth: 0,
    abstention: {
      kind: 'enclosing-assert',
      sentence:
        `${pass.definitions.nameOf(feature) ?? `«${feature.eClass}»`} is not read: ${effectiveQualifiedName(model, owner)}'s asserted equation ` +
        'sets it equal to another `default`: both give way, so it has no value',
    },
  };
}

function defineScalar(
  model: Model,
  contextId: ElementId,
  feature: ElementRecord,
  name: string,
  candidates: readonly DefiningEquation[],
  pass: ScalarPass,
  flight: ElementId = feature.id,
): ScalarAnswer {
  // The unit-aware derivation's guard, at the same count: past the cap at
  // once, before the nest below is measured, and never settled.
  if (definitionsInFlight(pass.inFlight) >= MAX_DERIVATION_DEPTH) {
    return { value: undefined, depth: MAX_DERIVATION_DEPTH + 1, contact: GUARD_CONTACT, deep: true };
  }
  const { chosen, contact, cause } = chooseDefinition(
    pass.inFlight,
    flight,
    candidates,
    (equation) => byEquation(model, contextId, feature, name, equation, pass),
    (a) => ({ answered: a.value !== undefined, deep: a.deep === true, contact: a.contact, cause: a.cause }),
  );
  // What every candidate tried met, the chosen one's included.
  const met = { ...(contact ? { contact } : {}), ...(cause ? { cause } : {}) };
  // Every candidate only read an equation back: no definition here.
  if (!chosen) return { ...NO_ANSWER, ...met };
  return { ...chosen, ...met };
}

/** Does `text` write an amount in a unit that is not the coherent one of its kind (`2 * 2.5 [km]`)? */
const writesOtherUnit = (text: string): boolean => unitRefsIn(text).map((u) => resolveUnit(u)).some((u) => u !== undefined && (u.factorToSI !== 1 || (u.offsetSI ?? 0) !== 0));

/** The unit of what a text with a `[unit]` in it comes to, the number `si`: SI where every amount in it is written so, and else a converted one. */
function amountsIn(text: string, si: Stored, unitOf: (name: string) => Stored | undefined): Stored | undefined {
  if (dimEqual(si.dimension, DIMENSIONLESS)) return undefined;
  const other = writesOtherUnit(text) || (quantityRefsIn(text) ?? []).some((n) => ((u) => u !== undefined && !isCoherent(u))(unitOf(n)));
  return other ? convertedNumber(si.dimension, si.name, si.offset) : si;
}

/** The value one defining equation gives `feature`, with the feature in flight through it. */
function byEquation(
  model: Model,
  contextId: ElementId,
  feature: ElementRecord,
  name: string,
  equation: DefiningEquation,
  pass: ScalarPass,
): ScalarAnswer {
  // A refused definition (shadowedEquation): no value, as the unit-aware derivation refuses it.
  if (shadowedEquation(model, equation).length > 0) return NO_ANSWER;
  if (equation.literals.size > 0) {
    // A `[unit]` literal has no scalar reading — the scalar scope is
    // unit-blind — so the value is the quantity the equation derives, in
    // coherent SI: `e == 640.0 [Wh] / power` is 3544.62 s, not a raw number
    // nobody wrote. A refusal there is the answer here too.
    const d = equationDerivation(
      model,
      feature.id,
      equationText(equation),
      pass.memo,
      contextId,
      name.includes('.') ? name : undefined,
    );
    const depth = d.depth ?? 1;
    if (d.reason === 'depth') return { value: undefined, depth, deep: true };
    const v = d.q ? siValue(d.q) : d.b;
    const exact = d.q ? siExact(d.q) : undefined;
    return { value: v, ...(exact ? { exact } : {}), depth, ...(d.contact ? { contact: d.contact } : {}), unit: (d.q && amountsIn(equationText(equation), { dimension: d.q.dimension, factor: 1, offset: d.q.absolute ? 1 : 0, name }, decidedScopeWith(model, contextId, pass, { depth: 0 }).unit)) ?? null };
  }
  const reads: ScalarReads = { depth: 0 };
  let value: unknown;
  let exact: Rational | undefined;
  let unit: Stored | null | undefined;
  try {
    const scope = decidedScopeWith(model, contextId, pass, reads);
    const r = evaluateDecided(equation.definition, scope.value, scope.exact);
    value = 'value' in r && (typeof r.value === 'number' || typeof r.value === 'boolean') ? r.value : undefined;
    exact = 'value' in r ? r.exact : undefined;
    unit = value === undefined ? undefined : (writtenIn(equation.definition, scope.unit) ?? null);
  } catch {
    // The engine's own stack ran out: as much a depth limit as the guard.
    return { ...NO_ANSWER, contact: mergeContact(reads.contact, GUARD_CONTACT) };
  }
  const depth = reads.depth + 1;
  const met = reads.contact ? { contact: reads.contact } : {};
  if (depth > MAX_DERIVATION_DEPTH) return { value: undefined, depth, deep: true, ...met };
  if (typeof value !== 'number') {
    return { value, depth, ...met, ...(unit !== undefined ? { unit } : {}), ...(value === undefined && reads.cause ? { cause: reads.cause } : {}) };
  }
  // The equation must also hold as QUANTITIES, with the feature read as that
  // number in its declared kind: `t == d` across a duration and a length is a
  // dimension clash, `dT == t1` on an offset scale is refused — neither fills
  // its feature with a raw magnitude, because the refusal is the answer.
  // Only a refusal of the QUANTITIES answers here: whether the equation's two
  // sides meet at this value is no question, since the value is its side's.
  const kind = quantityKindOf(model, feature.id);
  const asQuantity: Quantity = {
    magnitude: value,
    dimension: kind.dimension ?? DIMENSIONLESS,
    ...(exact ? { exact } : {}),
  };
  const judged = evaluateConstraintQuantityDetailed(model, equationRecord(equation), {
    fallback: (ref) => (ref === name ? asQuantity : undefined),
    memo: pass.memo,
  });
  const refused = isRefusalReason(judged.reason) && judged.reason !== 'tie';
  return refused ? { value: undefined, depth, ...met } : { value, ...(exact ? { exact } : {}), depth, ...met, ...(unit !== undefined ? { unit } : {}) };
}

/**
 * The feature an asserted equation defines — its bare name, when the
 * constraint is an `assert constraint` reading `name == <expr>` and `name` is
 * a valueless feature of the constraint's owner — or `undefined` for any other
 * constraint, a `require`d equation of the same shape included.
 */
export function definedFeatureOf(model: Model, constraint: ElementRecord): ElementRecord | undefined {
  if (constraint.ownerId == null || !isAsserted(constraint)) return undefined;
  // A conjunction is no definition: its row is the conjunction, judged whole, and each equation in it defines
  // what it does as the conjunct it is ({@link assertConjuncts}).
  if (assertConjuncts(model, constraint).length > 1) return undefined;
  // The equation as every reader of definitions parses it — a `[unit]`
  // literal included (`e == 640.0 [Wh] / power`).
  for (const name of namesDefinedBy(model, constraint)) {
    const feature = effectiveFeatures(model, constraint.ownerId).find(
      (f) => effectiveNameOf(model, f) === name && !hasStatedValue(model, f) && !writesStandingDefault(model, f),
    );
    if (feature) return feature;
  }
  return undefined;
}

/**
 * The name → feature-id map a scope rooted at `contextId` resolves through:
 * every feature reachable from the context whose stated value is read there,
 * under its dotted chain and — by the rule of the one walk every scope shares
 * ({@link DefiningEquations.scope}) — its bare name. Exposed so a caller can
 * ask WHICH feature a name denotes before deciding how to compare it.
 */
export function featureIdsFor(
  model: Model,
  contextId: ElementId,
  definitions: DefiningEquations = sharedDefinitions(model),
): Map<string, ElementId> {
  return new Map(definitions.scope(contextId, 'value'));
}

/** A literal number a feature states, with its exact reading (`statedRational` of ./exact) and the unit it is stated in. */
function literalAnswer(value: number, f: ElementRecord, pass: ScalarPass): ScalarAnswer {
  const exact = statedRational(value, f.attrs.valueText);
  return { value, ...(exact ? { exact } : {}), depth: 0, unit: storedAs(pass.model, f.id, effectiveNameOf(pass.model, f) ?? f.id, pass.memo) ?? null };
}

/**
 * The memo key of a feature's value: the feature, the instance it is read in and the
 * context that changes what it reads ({@link DefiningEquations.readAt}). One feature
 * read in one instance from two contexts has two values, so neither is dropped.
 */
export function valueKey(id: ElementId, inst?: string, at?: ElementId): string {
  if (inst !== undefined) return at !== undefined ? `${instanceKey(id, inst)}@${at}` : instanceKey(id, inst);
  return at !== undefined ? instanceKey(id, at) : id;
}

/**
 * The value of one feature: a literal directly, an expression through the
 * feature's owner scope — or, given `at`, through the scope of the context
 * that changes what it reads, as that context's own value
 * ({@link DefiningEquations.readAt}). Given `inst`, the expression is read in
 * that instance (A.2): every name it reads is rebased into `inst`, so a bound
 * partner reads the instance's own value (M2's `q.L` = 2 × 25 = 50). A cycle
 * (`a = b + 1; b = a + 1`) yields `undefined` rather than a hang — the
 * conservative answer.
 */
function valueOfFeature(
  model: Model,
  id: ElementId,
  pass: ScalarPass,
  at?: ElementId,
  inst?: string,
): ScalarAnswer {
  const feat = model.get(id);
  if (!feat) return NO_ANSWER;
  // A value that contradicts a binding it redefines is not the feature's: the
  // model states both, and neither is read (the unit-aware path refuses it).
  if (pass.definitions.contradiction(feat)) return NO_ANSWER;
  // So too a value written with `=` that a binding joins, in this instance, to
  // another written with `=` that differs (A.5, d1plain): the binding's
  // finding reports the two, and neither is read.
  const against =
    inst !== undefined && !readsStated(pass.stated, inst, pass.definitions.nameOf(feat)) ? statedAgainstBoundAt(model, feat, inst) : undefined;
  if (against !== undefined) return { value: undefined, depth: 0, abstention: { kind: 'two-values', sentence: against } };
  // A `default` a binding overrides gives way — per feature, or at the one
  // instance where a held redefinition of it falls through (`held-redef`).
  const raw = defaultGivesWayIn(model, feat, inst) ? undefined : statedValueOf(model, feat);
  if (raw === undefined || raw === null) {
    // A redefinition that states nothing, in a context that changes what the
    // value it redefines reads: that value, read there.
    const inherited = at === undefined ? pass.definitions.redefinedValueOf(feat) : undefined;
    return inherited ? valueOfFeature(model, inherited.target.id, pass, inherited.at, inst) : NO_ANSWER;
  }
  if (typeof raw === 'number') return literalAnswer(raw, feat, pass);
  if (typeof raw === 'boolean') return { value: raw, depth: 0 };
  if (typeof raw !== 'string') return NO_ANSWER;
  const s = raw.trim();
  const string = stringValue(s);
  if (string !== undefined) return { value: string, depth: 0 };
  const key = valueKey(id, inst, at);
  if (pass.inFlight.has(key)) return cameBackTo(returnTo(pass.inFlight, key));
  if (nestsWithoutEnd(pass.inFlight, key)) return { value: undefined, depth: MAX_DERIVATION_DEPTH + 1, contact: GUARD_CONTACT, deep: true };
  const hit = pass.answers.get(key);
  if (hit) {
    if (inst !== undefined) replayLookups(pass.asked.get(key));
    return hit;
  }
  if (inst === undefined) return expressionAnswer(model, feat, s, key, pass, at);
  // Read for an instance: the questions the reading asks of its spelling are
  // kept with the answer, and asked again wherever it is taken from the memo.
  const { value: answer, lookups } = lookupsWhile(() => expressionAnswer(model, feat, s, key, pass, at, inst));
  if (lookups.length > 0 && pass.answers.get(key) === answer) pass.asked.set(key, lookups);
  return answer;
}

/**
 * {@link valueOfFeature} of a feature whose stated value is the expression
 * `s`, worked out and, where it is a fact about the model, settled under `key`.
 */
function expressionAnswer(
  model: Model,
  feat: ElementRecord,
  s: string,
  key: string,
  pass: ScalarPass,
  at?: ElementId,
  inst?: string,
): ScalarAnswer {
  let node: ExprNode | undefined;
  try {
    node = parseExpr(s);
  } catch {
    // A unit literal (`a + 0.5 [m]`) is no scalar expression, and has no
    // scalar value. Its names are read all the same, for what they meet — a
    // feature read back into its own derivation, a chain past the cap — as
    // the unit-aware derivation meets it there: an equation over this feature
    // then fails for the same reason on both paths, and where no other gives
    // a value, both answer with the same failure.
  }
  const refs = node ? undefined : quantityRefsIn(s);
  if (!node && !refs) {
    pass.answers.set(key, NO_ANSWER);
    return NO_ANSWER;
  }
  // A value expression reading a name the feature declares itself, which its
  // owner's scope — or the scope it is read in — answers with another feature:
  // no value (shadowedNamesOf).
  const reading = at !== undefined ? { ...feat, ownerId: at } : feat;
  if (shadowedNamesOf(model, reading, node ? referencedNames(node) : refs!).length > 0) {
    pass.answers.set(key, NO_ANSWER);
    return NO_ANSWER;
  }
  const reads: ScalarReads = { depth: 0 };
  let answer: ScalarAnswer;
  pass.inFlight.set(key, undefined);
  try {
    const where = at ?? feat.ownerId;
    const inner = where != null ? decidedScopeWith(model, where, pass, reads, inst) : undefined;
    if (node) {
      const r = evaluateDecided(node, inner?.value ?? (() => undefined), inner?.exact);
      answer = 'value' in r ? settled(r.value, reads, r.exact, writtenIn(node, inner?.unit ?? (() => undefined)) ?? null) : settled(undefined, reads);
    } else {
      for (const ref of refs!) inner?.value(ref);
      const own = storedAs(model, feat.id, effectiveNameOf(model, feat) ?? feat.id, pass.memo);
      const unit = own && inner && isCoherent(own) ? amountsIn(s, own, inner.unit) : own;
      answer = { ...settled(undefined, reads), ...(unit ? { unit } : {}) };
    }
  } catch {
    // The engine's own stack ran out: a depth limit, never settled.
    answer = { ...NO_ANSWER, contact: mergeContact(reads.contact, GUARD_CONTACT) };
  } finally {
    pass.inFlight.delete(key);
  }
  if (!answer.contact) pass.answers.set(key, answer);
  return answer;
}

/** A per-instance read of `name` in `instance` that threw, as its `internal` abstention ({@link failedReadingSentence}). */
function failedReading(name: string, instance: string, e: unknown): ScalarAnswer {
  return { value: undefined, depth: 0, abstention: { kind: 'internal', sentence: failedReadingSentence(name, instance, e) } };
}

/**
 * The value a name no stated reading answers gets through a BINDING, read in
 * one instance (A.2.2): the name's instance, rebased to `inst`, spells a
 * symbol (`S`) a binding holds, and {@link boundSourceIn} finds the OUTERMOST
 * frame root whose component joins the path. The valued member there is read
 * in the root's generic instance (A.2.3) — a derived member in its own
 * instance, M2's `q.L` = 2 × 25 = 50 — and read in the unit the feature it
 * fills declares ({@link carriedInto}). An abstention returns the A.9 sentence;
 * a name an enclosing assert constrains abstains with `enclosing-assert`;
 * `undefined` where no binding holds the symbol. A throw becomes `internal`.
 */
function valueBoundInInstance(
  model: Model,
  contextId: ElementId,
  name: string,
  pass: ScalarPass,
  inst: string,
): ScalarAnswer | undefined {
  const definitions = pass.definitions;
  const d = definitions.denote(contextId).get(name);
  const sep = name.lastIndexOf('.');
  const ownName = sep >= 0 ? name.slice(sep + 1) : name;
  const child = d
    ? rebaseInstance(definitions, contextId, inst, d.instance)
    : `${inst}::${ownName}`;
  const symbol = `${child}::${ownName}`;
  // The feature the name denotes there: the unit the value is read in.
  const target = d ? definitions.carrier(d.reader, d.feature) : undefined;
  let src: BoundSource | undefined;
  try {
    src = boundSourceIn(model, symbol);
  } catch (e) {
    return failedReading(ownName, child, e);
  }
  if (!src) return undefined;
  if ('abstain' in src) {
    // A `default` the binding holds per FEATURE, which this instance reads as
    // its value (F8, A.4 Part 2): the outermost component states none and its
    // every default is a literal agreeing exactly, so the default stands — or
    // states only values asserted equations give, which no default takes
    // (`standsAgainstAssertsIn`: T4E's q's L0, held per feature by q5's).
    if (src.abstain === 'defaults-differ' || (src.abstain === 'two-values' && standsAgainstAssertsIn(model, symbol))) {
      let stand: ElementRecord | undefined;
      try {
        stand = defaultStandsIn(model, symbol);
      } catch (e) {
        return failedReading(ownName, child, e);
      }
      const value = stand?.attrs.value;
      if (typeof value === 'boolean') return { value, depth: 0 };
      if (typeof value === 'number') {
        const literal = literalAnswer(value, stand!, pass);
        try {
          return inDeclaredUnit(literal, carriedInto(model, target, stand, () => evaluateQuantity(model, stand!.id), literal, name, child));
        } catch (e) {
          return failedReading(ownName, child, e);
        }
      }
    }
    const sentence =
      src.abstain === 'past-cap' ? `${ownName} is not read in ${child}: ${src.sentence}` : src.sentence;
    return { value: undefined, depth: 0, abstention: { kind: src.abstain, sentence } };
  }
  // Read the valued member in the frame root's generic instance (A.2.3).
  let answer: ScalarAnswer | undefined;
  try {
    answer = answerFor(model, src.root, src.via.source, pass, definitions.instanceNameOf(src.root));
  } catch (e) {
    return failedReading(ownName, child, e);
  }
  if (!answer) return undefined;
  if (answer.value === undefined) return answer;
  const sd = definitions.denote(src.root).get(src.via.source);
  const sourceSymbol = sd ? definitions.symbolOf(sd) : src.via.source;
  const { root, via } = src;
  let read: ScalarAnswer;
  let sourceUnit: string | undefined;
  try {
    const source = sd ? definitions.carrier(sd.reader, sd.feature) : undefined;
    sourceUnit = source ? declaredFacetsOf(model, source.id).unit : undefined;
    read = inDeclaredUnit(answer, carriedInto(model, target, source, () => boundSourceQuantity(model, root, via.source, pass.memo), answer, name, child));
  } catch (e) {
    return failedReading(ownName, child, e);
  }
  // The source's value as the sentence prints it, in the unit it was computed
  // in: the quantity the binding carried, else the number as written in the
  // source's declared unit. A quantity in no known unit, read into a feature
  // that reads in one, has no figure to print (the converted one is the reading).
  const sourceReading: { sourceValue?: number | boolean | string; sourceUnit?: string } = {};
  const carriedQuantity = read.carried?.quantity;
  if (carriedQuantity !== undefined) {
    if (carriedQuantity.unit !== undefined) Object.assign(sourceReading, { sourceValue: carriedQuantity.magnitude, sourceUnit: carriedQuantity.unit });
    else if (read.carried?.unit === undefined) sourceReading.sourceValue = carriedQuantity.magnitude;
  } else if (typeof answer.value === 'number' || typeof answer.value === 'boolean' || typeof answer.value === 'string') {
    sourceReading.sourceValue = answer.value;
    if (sourceUnit !== undefined) sourceReading.sourceUnit = sourceUnit;
  }
  return {
    ...read,
    depth: answer.depth + 1,
    via: {
      bindingIds: via.bindingIds,
      source: via.source,
      sourceSymbol,
      root,
      ...sourceReading,
    },
  };
}

/**
 * The value a binding carries into one instance, as the scalar reading
 * compares it (A.2.2): its number in the unit `target` — the feature the name
 * denotes there — DECLARES ({@link declaredFacetsOf}), which is the unit a bare
 * literal beside it is read in (the bare-literal contract) and the unit the
 * solver lane stores it in; with the quantity it is beside it, for the
 * unit-aware reading of the body ({@link ScalarAnswer.carried}). The scalar
 * reading is unit-blind and read the source's number as written: q1's `L =
 * 5000.0 [g]` filled P's `load` (kg) with 5000, and `load <= cap` against `cap
 * = 10.0 [kg]` was violated on all four surfaces, where it holds.
 *
 * `undefined` where nothing is converted: a plain literal into a feature that
 * declares no unit or kind — every unitless model, read as it always was — or
 * a plain number, read in the declared unit as written. A feature that
 * declares neither reads the number as written (the bare-literal contract of a
 * plain `x`), with the quantity beside it. Where the number cannot be read in
 * the declared unit — the source's quantity is of another dimension, in a unit
 * nothing converts, or has no reading in units at all — it stands as written,
 * and says so ({@link ScalarAnswer.unconverted}): no comparison is made on it.
 */
function carriedInto(
  model: Model,
  target: ElementRecord | undefined,
  source: ElementRecord | undefined,
  quantity: () => Quantity | undefined,
  answer: ScalarAnswer,
  name: string,
  instance: string,
): CarriedRead | undefined {
  if (typeof answer.value !== 'number') return undefined;
  const declared = target ? declaredFacetsOf(model, target.id) : {};
  const written = source ? declaredFacetsOf(model, source.id) : {};
  const states = (f: ReturnType<typeof declaredFacetsOf>): boolean => f.unit !== undefined || f.kindDimension !== undefined;
  if (!states(declared) && !states(written) && typeof source?.attrs.value === 'number') return undefined;
  const ownName = name.slice(name.lastIndexOf('.') + 1);
  const unread = (why: string): string => `${ownName} is not read in ${instance}: ${why}, so no comparison is made on it`;
  const dimension = declared.unitDimension ?? declared.kindDimension;
  const sourceDimension = written.unitDimension ?? written.kindDimension;
  // No reading in units: the number as the source declares it, where that is
  // a literal or a value already read in the source's unit (a binding behind
  // a binding) — else nothing says what unit the number is in.
  const q =
    quantity() ??
    (sourceDimension !== undefined && (typeof source?.attrs.value === 'number' || (answer.via !== undefined && answer.unconverted === undefined))
      ? {
          magnitude: answer.value,
          dimension: sourceDimension,
          ...(written.unit !== undefined ? { unit: written.unit } : {}),
          ...(answer.exact !== undefined ? { exact: answer.exact } : {}),
        }
      : undefined);
  if (q === undefined) {
    const same = declared.unit === written.unit && (dimension === undefined) === (sourceDimension === undefined) &&
      (dimension === undefined || dimEqual(dimension, sourceDimension!));
    return same ? undefined : { unconverted: unread(`the value the binding carries into it has no reading in units`) };
  }
  const unit = q.unit !== undefined ? resolveUnit(q.unit) : undefined;
  const plain =
    dimEqual(q.dimension, DIMENSIONLESS) &&
    q.convertedFrom === undefined &&
    (q.unit === undefined || (unit !== undefined && unit.factorToSI === 1 && (unit.offsetSI ?? 0) === 0));
  if (plain) return undefined;
  const carried: Carried = { quantity: q, name, instance };
  const shown = `${q.magnitude}${q.unit !== undefined ? ` [${q.unit}]` : ` (${dimToString(q.dimension)}, coherent SI)`}`;
  if (dimension === undefined) {
    // A feature that declares neither reads the number as written — the
    // number the solver lane reads too where that is the quantity's own in
    // coherent SI. Where it is not, a bare number beside it is read in no
    // unit the model states: `2.0 * K` over K's `25000.0 [g]` is 50000 as
    // written and 50 kg to the numeric surface and the SMT engine, and UB4's
    // `q.p.load <= 1000.0` was F on the one and T on the others (gate (e)'s
    // case, reached through a binding).
    if (dimEqual(q.dimension, DIMENSIONLESS)) return { carried };
    const si = quantityIn(q, undefined);
    const same =
      si !== undefined &&
      (si.exact !== undefined && answer.exact !== undefined ? compareRationals(si.exact, answer.exact) === 0 : si.magnitude === answer.value);
    if (same) return { carried };
    return {
      carried,
      unconverted: unread(
        `the binding carries ${shown} into it, and it declares no unit or kind: a bare number beside it is read ` +
          'in no unit the model states',
      ),
    };
  }
  if (!dimEqual(dimension, q.dimension)) {
    return {
      carried,
      unconverted: unread(`the binding carries ${shown} into it, a quantity of ${dimToString(q.dimension)} where it declares ${dimToString(dimension)}`),
    };
  }
  const into = quantityIn(q, declared.unit);
  if (!into) return { carried, unconverted: unread(`the binding carries ${shown} into it, and no conversion reads that in ${declared.unit ?? 'SI'}`) };
  return {
    value: into.magnitude,
    ...(into.exact !== undefined ? { exact: into.exact } : {}),
    carried: declared.unit !== undefined ? { ...carried, unit: declared.unit } : carried,
    ...(declared.unit !== undefined ? { unit: storedAs(model, target!.id, ownName, new Map()) } : {}),
  };
}

/** What {@link carriedInto} makes of a value a binding carries: the number in the declared unit, the quantity, the caveat. */
interface CarriedRead {
  value?: number;
  exact?: Rational;
  carried?: Carried;
  unconverted?: string;
  unit?: Stored;
}

/** The unit of a number written in `unit`, once it is converted to coherent SI. */
const inSi = (unit: Stored | undefined): Stored | undefined => (unit === undefined || isCoherent(unit) ? unit : convertedNumber(unit.dimension, unit.name, unit.offset));

/** `answer` with what {@link carriedInto} made of it: the number in the declared unit (and only its exact reading), the quantity, the caveat. */
function inDeclaredUnit(answer: ScalarAnswer, into: CarriedRead | undefined): ScalarAnswer {
  if (!into) return answer;
  const { exact: _written, ...rest } = answer;
  const converted = into.value !== undefined;
  // A feature that declares a unit is read in it, whatever a binding carries; one that declares none, as what it carries is written.
  const unit = into.unit ?? (converted && answer.unit ? inSi(answer.unit) : answer.unit);
  return {
    ...(converted ? rest : answer),
    ...(converted ? { value: into.value } : {}),
    ...(unit !== undefined ? { unit } : {}),
    ...(converted && into.exact !== undefined ? { exact: into.exact } : {}),
    ...(into.carried ? { carried: into.carried } : {}),
    ...(into.unconverted ? { unconverted: into.unconverted } : {}),
  };
}

/**
 * The value of a feature where it is declared, as every surface that shows or hands on a value gives it: a number in the
 * unit the feature declares, in coherent SI where it declares none. `{ unknown: true }` where there is nothing to
 * evaluate, a name in it is unresolved, or the check refuses it ({@link isRefusalReason}: units that do not agree, two
 * values for one feature): what a check will not read is no value elsewhere either.
 */
export function evaluateFeatureValue(model: Model, featureId: ElementId): EvalResult {
  // The value a binding holds it to is the table's ({@link propagatedValue}), where it has none of its own.
  const value = evaluateFeatureValues(model, [featureId]).get(featureId) ?? propagatedValue(model, featureId, { flows: false });
  return value !== undefined ? { value } : { unknown: true };
}

/** {@link evaluateFeatureValue} of each of `ids` that has one, over one pass. */
export function evaluateFeatureValues(model: Model, ids: Iterable<ElementId>): Map<ElementId, unknown> {
  const read = pathValuesNested(model);
  const pass = newPass(read);
  const out = new Map<ElementId, unknown>();
  for (const id of ids) {
    const value = publishedValue(read, id, pass);
    if (value !== undefined) out.set(id, value);
  }
  return out;
}

function publishedValue(model: Model, id: ElementId, pass: ScalarPass): unknown {
  const plain = featureAnswer(model, id, pass).value;
  const el = model.get(id);
  // A default a binding overrides is not what the feature states: the binding is read below.
  const stated = el === undefined || defaultGivesWay(model, el) ? undefined : el.attrs.value;
  // A number or a word the feature states is what it states: the unit beside it is the feature's.
  if (typeof stated === 'number' || typeof stated === 'boolean' || typeof plain === 'string') return plain;
  // One read from a feature two asserted equations give two values has none: the first one written is not chosen.
  if (readsContradictedDefinition(model, id)) return undefined;
  const d = valueDerivation(model, id, pass.memo);
  // A number past what a double holds has no value to print: `1e300 * 1e300` is not infinite.
  const held = (v: unknown): unknown => (typeof v === 'number' && !Number.isFinite(v) ? undefined : v);
  if (d.q !== undefined) return held(quantityIn(d.q, declaredFacetsOf(model, id).unit)?.magnitude);
  if (d.b !== undefined) return d.b;
  if (isRefusalReason(d.reason) || d.reason === 'dimension') return undefined;
  // A value in a unit the registry does not know is its bare number, in that unit. Met with a quantity in another, or
  // multiplied by one (`10 [kg] * 50 ['%']`), the bare number is in no unit at all, and the check refuses it (gate (f)).
  if (d.reason === 'unit') {
    const amount = foreignAmountOf(model, id, pass.memo);
    if (typeof amount === 'string' && amount !== 'number') return undefined;
  }
  // The scalar reading compares and adds the numbers as written. Where one of them is a quantity's and the unit-aware
  // reading has no answer, that is a guess: 1000 [kg] is not less than 5000 [g].
  if (typeof plain !== 'string' && d.reason !== 'unit' && restsOnQuantity(model, id, pass.memo)) return undefined;
  return held(plain);
}

/**
 * Is a quantity among the features the value of `id` is computed from: through values, asserted equations and bindings
 * alike? `id` itself is not asked.
 */
function restsOnQuantity(model: Model, id: ElementId, memo: DerivationMemo, seen = new Set<ElementId>()): boolean {
  if (seen.has(id)) return false;
  seen.add(id);
  const el = model.get(id);
  if (el?.ownerId == null) return false;
  const definitions = sharedDefinitions(model);
  const own = definitions.nameOf(el);
  const stated = statedValueOf(model, el);
  const asserted = stated !== undefined || own === undefined ? [] : definitions.of(el.ownerId, own);
  if (asserted.some((eq) => eq.literals.size > 0)) return true;
  const names = typeof stated === 'string' ? (quantityRefsIn(stated) ?? []) : asserted.flatMap((eq) => relationNamesOf(equationText(eq)));
  const among = definitions.denote(el.ownerId);
  const read = names.filter((n) => n !== own).flatMap((n) => among.get(n)?.feature.id ?? []);
  return [...read, ...(stated === undefined ? boundTo(model, id, memo) : [])].some((f) => {
    const { unit, kindDimension } = declaredFacetsOf(model, f);
    return unit !== undefined || kindDimension !== undefined || restsOnQuantity(model, f, memo, seen);
  });
}

/**
 * The value the dotted `path` has where the relation `el` reads it: the answer
 * the check's own SCALAR scope gives it ({@link combinedAnswer}), over a pass of
 * its own — so `q.m2`, over `part q : Q { :>> K = 25.0 }` and Q's derived `m2`
 * (`10.0 - 2.0 * K`), is q's own value (−40), not the 9 the feature `Q::m2`
 * has where it is declared ({@link evaluateFeatureValue}). `undefined` where
 * that reading finds none there — a path it abstains on (a derived value a
 * binding carries into the instance, M2's `q.p.m2`, until it reads per
 * instance), a value the unit-aware reading alone derives (a unit literal
 * applied to a computed operand, xtrack's `r.total`), or one that is no
 * number, boolean or string: the honest print is "no value", never the
 * feature's value elsewhere. It is NOT the check's verdict reading: a row the
 * check refuses can still print the value this scope finds (a `p.total` of
 * 4 GiB beside an inconclusive row); `check.reads` (F5) replaces it.
 */
export function valueAtPath(model: Model, el: ElementRecord, path: string): number | boolean | string | undefined {
  const value = combinedAnswer(model, el, newPass(model))(path)?.value;
  return typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string' ? value : undefined;
}

/** {@link evaluateFeatureValue} within a pass, as the scalar scope's answer. */
function featureAnswer(model: Model, featureId: ElementId, pass: ScalarPass): ScalarAnswer {
  const el = model.get(featureId);
  if (!el) return NO_ANSWER;
  if (pass.definitions.contradiction(el)) return NO_ANSWER;
  // A default a binding overrides is no value of the feature's (statedValueOf).
  const raw = defaultGivesWay(model, el)
    ? undefined
    : el.attrs.value !== undefined
      ? el.attrs.value
      : el.attrs.expression;
  if (raw === undefined || raw === null) {
    // No value of its own: the equation beside it may fix one (CV-17).
    const own = pass.definitions.nameOf(el);
    if (own && el.ownerId != null) return answerFor(model, el.ownerId, own, pass) ?? NO_ANSWER;
    return NO_ANSWER;
  }
  if (typeof raw === 'number') return literalAnswer(raw, el, pass);
  if (typeof raw === 'boolean') return { value: raw, depth: 0 };
  if (typeof raw !== 'string') return NO_ANSWER;
  const reads: ScalarReads = { depth: 0 };
  try {
    const scope = decidedScopeWith(model, el.ownerId ?? featureId, pass, reads);
    const node = parseExpr(raw);
    const r = evaluateDecided(node, scope.value, scope.exact);
    return 'value' in r ? settled(r.value, reads, r.exact, writtenIn(node, scope.unit) ?? null) : settled(undefined, reads);
  } catch {
    return NO_ANSWER;
  }
}

/** A single constraint-check outcome. */
export interface ConstraintCheck {
  /** Element id of the constraint/requirement carrying the expression. */
  id: ElementId;
  /** Owner element id (the subject/requirement context), if any. */
  ownerId: ElementId | null;
  /** The boolean expression source that was evaluated. */
  expression: string;
  /** The words of the file, where `expression` is the formula a call in them is read as ({@link ./written-text}). */
  written?: string;
  result: 'satisfied' | 'violated' | 'unknown';
  message: string;
  /**
   * The body read once per context through the features that specialise a
   * measure it names — set only when the measure has no value where the
   * constraint is written and something specialises it. `result` stays the
   * constraint's own answer (`unknown`): the instances are readings of it
   * elsewhere, and two contexts may disagree. See {@link SpecialisationInstance}.
   */
  instances?: SpecialisationInstance[];
  /**
   * Set on a check that is no relation of the model's but a value it states
   * twice ({@link contradictions}): `binding` for a redefinition whose value
   * conflicts with a binding it overrides, `clash` for two bindings a context
   * inherits under one name, `bind` for a binding connector whose two ends
   * the model states different values for ({@link bindingConflicts}). Its
   * `id` is the redefinition's, `<the other feature's id>@<the context's
   * id>`, or the connector's — `<its id>@<the context's id>` in a context
   * that specialises its owner — and `equations` for asserted equations that
   * give one feature with no value two values ({@link definitionConflicts}),
   * `<the feature's id>@<the id of the element they meet in>`.
   */
  conflict?: 'binding' | 'clash' | 'bind' | 'equations';
  /**
   * Set on an `unknown` that is a comparison whose two sides are equal within
   * the evaluators' tolerance and that no exact reading decides (the tie rule
   * of ./exact): another reading of the same values may not decide it either,
   * and the numeric surface abstains with it.
   */
  tie?: true;
  /**
   * The values the row read through an instance of their own (F5), for the
   * witness and the value-source clause — set only where a binding was read
   * per instance. `path` is the path the relation writes it as.
   */
  reads?: InstanceRead[];
  /**
   * The two sides of the comparison in SI and their dimension, where the check
   * read a value a binding carries in as the quantity it is: the literal and
   * SMT notes print `(x vs y in M, coherent SI)` from them, as for any other
   * row the unit-aware reading compared.
   */
  sides?: ConstraintSides;
  /** Set where the relation is false and the model does not ask for it there ({@link ./constraint-standing}): `message` says why. */
  notAsked?: true;
  /** On a worklist row's check ({@link checksByRow}) only: why the row abstains (A.9). */
  cause?: InstanceAbstention;
}

/** The two sides of a comparison in SI, and the dimension it was made in ({@link ConstraintCheck.sides}). */
export interface ConstraintSides {
  lhsSI: number;
  rhsSI: number;
  exactSides?: readonly [string, string];
  dimension: string;
}

/**
 * One reading of a target through the features that specialise the measure it
 * names, in one context.
 *
 * The shape is a brief's: `package Common { attribute m : Real; require
 * constraint t { m >= 0.9 } }` states the target on an abstract measure that
 * carries no value by design, and each layer gives its own estimate as a
 * feature that subsets or redefines it (`package LA { attribute m :>
 * Common::m = 0.78; }`). Every value of `LA::m` is a value of `Common::m`, so
 * an estimate that misses the target is a real miss — but `LA` and `PA` may
 * disagree, so no single value is invented for `Common`: the target is read
 * once per context, and the constraint's own verdict stays unknown.
 */
export interface SpecialisationInstance {
  /** The namespace the specialiser is written in (`LA`, `PA`): the instance's context. */
  contextId: ElementId;
  /** The context's name, as the messages print it. */
  context: string;
  /**
   * The feature the instance is anchored at: the specialiser of the first
   * measure the body names (a context that specialises none of them is never
   * an instance).
   */
  featureId: ElementId;
  /** The anchor's fully qualified name. */
  qualifiedName: string;
  /** The anchor's value, when it has one that could be read. */
  value?: number | boolean | string;
  /** Each measure the body names, and the feature that stands for it in this context. */
  bindings: SpecialisationBinding[];
  result: 'satisfied' | 'violated' | 'unknown';
  /**
   * The finding, worded for the specialiser it is anchored at —
   * `LA::m = 0.78 misses Common::t (m >= 0.9)` — and shared by the validator
   * and the app's Check, so both say the same thing.
   */
  message: string;
  /**
   * On a violated `assert` row whose `default` stood: why it did, and how to write the value instead
   * ({@link standingDefaultSentence}). Already in {@link message}; kept apart so the numeric surface's
   * row says it beside the relation's own reason.
   */
  standing?: string;
  /**
   * For a reading in a context that specialises the constraint's owner
   * ({@link readInContexts}): the pipeline's own sentence — what a check of the
   * constraint in that context says (`Constraint violated: …`, `Could not
   * evaluate: …`), as the verification lane reads it.
   */
  detail?: string;
  /**
   * The instance this reading is read AS (F5): for an element-context row it is
   * `instanceNameOf(contextId)`; a group's rows spell the full instance path
   * (`{@link instance}`) or the generic `({D}'s own)`.
   */
  readAs?: string;
  /** The instance path the row names, for an expanded group (F7 only). */
  instance?: string;
  /**
   * On a reading of the clause as one of a requirement IN the one asked for there ({@link ./requirement-clauses}): the way to the
   * requirement that says it, outermost first, and what is read, by the names of the one around.
   */
  through?: readonly ElementId[];
  expression?: string;
  /**
   * On a group row whose instance is an element's own instance (q2's `part
   * :>> p { … }` for q2's p; {@link InstanceGroup.standsFor}): that element.
   * The row is the relation read in it, and no context row reads it there.
   */
  elementId?: ElementId;
  /** Set on the generic (definition's own) row of an expanded group (F7). */
  generic?: true;
  /** Set when the reading met a binding ({@link readInContexts}, F5). */
  via?: true;
  /**
   * On the one row of a group left unexpanded past an instance cap
   * ({@link InstanceGroup.refusal}): how many instances it holds, none of them
   * read, and the cap — the roll-up counts them `unread` (PI-7).
   */
  unread?: { count: number; cap: string; atLeast?: true };
  /** The element the anchor rule re-anchored this row to (H6a). */
  anchorId?: ElementId;
  /** Why the reading abstained, when it did (A.9). */
  abstention?: InstanceAbstention;
  /** As {@link ConstraintCheck.notAsked}, of this reading. */
  notAsked?: true;
  /**
   * Why an `unknown` reading has no verdict (A.9), whichever step abstained:
   * the reading itself ({@link abstention}), or a name it read through a
   * binding and found no value for (`defaults-differ`, `free`, …). Each row's
   * sentence names its own instance; the kind is what the rows of one relation
   * share, and what the app's Solve producer folds them by (C.2).
   */
  cause?: InstanceAbstention;
  /** The values the row read, for the value-source message and the witness (F5). */
  reads?: InstanceRead[];
  /**
   * On a violated row: the {@link InstanceRead.path} of the read whose value
   * breaks the relation ({@link breakingRead}) — the one a finding names and
   * points at. Unset where the reads cannot say which: the finding then names
   * the first read a binding carried.
   */
  breaks?: string;
  /**
   * On a violated group row whose breaking value ({@link breaks}) is one the
   * instance's own element redefines and no read carries (194): that value, so
   * the finding names it and points at the redefinition that states it. It is
   * no read, so no engine and no witness sees it.
   */
  redefined?: InstanceRead;
  /**
   * On a violated group row: its anchor is a line the instance shares with every
   * instance of a definition its element is typed by (the literal `R::q::L =
   * 50.0` under `part r1 : R`), the one cause of each of their findings
   * ({@link instanceRollup} folds them into one).
   */
  sharedAnchor?: true;
  /** The two sides in SI where the row read a carried value as a quantity ({@link ConstraintCheck.sides}). */
  sides?: ConstraintSides;
}

/** One measure of a {@link SpecialisationInstance}, bound to its specialiser. */
export interface SpecialisationBinding {
  /** The bare name the body reads. */
  name: string;
  featureId: ElementId;
  qualifiedName: string;
  value?: number | boolean | string;
  /** The unit the value is written in, when it carries one. */
  unit?: string;
  /**
   * The instance the context reads the name for, where the name reaches its
   * feature through another one (`pb`'s `r2.load` over `ref part r1 = p50`
   * reads p50's `load`): the finding names this instance, not the feature
   * the last link ends at.
   */
  instance?: string;
}

/**
 * One value a per-instance reading read, for the value-source message and the
 * literal/SMT witness (F5): the path in the row's scope, the feature it
 * resolves to, the symbol the witness prints, and the value itself.
 */
export interface InstanceRead {
  path: string;
  featureId: ElementId;
  symbol: string;
  value?: number | boolean | string;
  exact?: string;
  /** The unit `value` is read in, where a binding carried it into the unit the filled feature declares. */
  unit?: string;
  /** Set on the one value {@link SpecialisationInstance.redefined} names: the feature is the redefinition that states it. */
  redefined?: true;
  /** On a {@link redefined} value that is no plain number: the text that states it (`5.0 * K`), which the finding quotes. */
  text?: string;
  /** `exact` is SI, read the way the encoder reads the feature — set on the unit-aware reads alone; every other read's `exact` is in the stored magnitude or the declared `unit`. */
  si?: true;
  via?: { bindingId: ElementId; sourcePath: string; sourceSymbol: string; sourceValue?: number | boolean | string; sourceUnit?: string };
}

/**
 * The counts an instance roll-up carries: how many instances a relation was
 * read in, and how they split by verdict (C.2). `listed` (on the diagnostic) is
 * the first few violated paths, `generic` the definition's own row count.
 */
export interface InstanceCounts {
  total: number;
  generic: number;
  satisfied: number;
  violated: number;
  unknown: number;
  unread: number;
  /** On a group left unexpanded at a cap that stopped the count: `unread` is a lower bound. */
  atLeast?: true;
}

/**
 * Evaluate every ConstraintUsage / RequirementUsage that carries a boolean
 * expression (`attrs.expression`, e.g. from a `require { … }` clause) against a
 * scope built from its subject context (its owner, then itself), classifying
 * each as satisfied / violated / unknown.
 *
 * A constraint left unknown because it names a measure with no value where it
 * is written is also read through the features that specialise that measure,
 * once per context — see {@link SpecialisationInstance}.
 */
export function checkConstraints(model: Model): ConstraintCheck[] {
  return drain(checkConstraintsSteps(model));
}

/**
 * Why the row of a type is open though a `default` stands in it: a binding of the type, `bind b.k = a.o;`, makes the number that of a
 * feature that states none there. Each thing of the type may have another one, and has a row of its own where it does.
 */
export function boundToNone(model: Model, el: ElementRecord, expr: string): string | undefined {
  const owner = el.ownerId === null ? undefined : model.get(el.ownerId);
  if (owner === undefined || !isDefinition(owner.eClass) || owner.eClass.endsWith('Package')) return undefined;
  for (const name of relationNamesOf(expr)) {
    const d = sharedDefinitions(model).denote(owner.id).get(name);
    if (d === undefined) continue;
    const symbol = `${d.instance}::${name.slice(name.lastIndexOf('.') + 1)}`;
    const source = boundSourceIn(model, symbol);
    if (source !== undefined && 'abstain' in source && (source.abstain === 'free' || source.abstain === 'defaults-differ') && defaultStandsIn(model, symbol) !== undefined) return source.sentence;
  }
  return undefined;
}

/**
 * {@link checkConstraints} in steps: yields after the instance groups are read,
 * between the readings of each relation and between those at the end, so that the page's
 * recompute can draw in between. Every step leaves the tables kept per revision
 * whole; the pass itself is of the model as it was at the first step, and is to
 * be dropped when the model changes.
 */
export function* checkConstraintsSteps(model: Model): Steps<ConstraintCheck[]> {
  const out: ConstraintCheck[] = [];
  // One pass for the sweep — its derivations, scalar and unit-aware, are
  // settled once; every constraint reads the same features.
  const pass = newPass(model);
  // The shared-usage and usage-owned groups F7 expands into per-instance rows,
  // keyed by relation for the loop below.
  const groupsByRelation = new Map<ElementId, InstanceGroup[]>();
  for (const g of instanceGroups(model)) {
    const list = groupsByRelation.get(g.relationId);
    if (list) list.push(g);
    else groupsByRelation.set(g.relationId, [g]);
  }
  for (const el of model.ofKind('ConstraintUsage', 'RequirementUsage')) {
    yield;
    const expr = el.attrs.expression;
    if (typeof expr !== 'string' || expr.trim() === '') {
      // Its body is written elsewhere, and this model is no reading that has it put in.
      const unread = typedAssertRefusal(model, el);
      if (unread !== undefined) out.push({ id: el.id, ownerId: el.ownerId, expression: '', result: 'unknown', message: `Could not evaluate: ${unread}` });
      continue;
    }

    const groups = groupsByRelation.get(el.id) ?? [];
    // A relation OWNED by a usage U (R17c/R17, R1-M2): its own row is U's
    // generic reading; each other instance gets a row of its own (F7). Unexpanded
    // (past a cap) it keeps today's refusal, in the group's sentence.
    const owned = groups.find((g) => g.usageId === el.ownerId);
    const shared = usageOwnedRefusal(model, el, relationNamesOf(expr));
    // The first relation that reads a table shared by all of them builds it, so each reading is a step of its own; and
    // the scopes left unread, which every judgement asks for and which take as long as the rest of the first, are another.
    yield;
    pass.definitions.withheldCauses();
    yield;
    const asRead: Judgement =
      owned !== undefined
        ? owned.expanded
          ? judgeConstraint(model, el, expr, pass)
          : { result: 'unknown', message: `Could not evaluate: ${owned.refusal!.sentence}`, gap: false }
        : shared
          ? { result: 'unknown', message: `Could not evaluate: ${shared}`, gap: false }
          : judgeConstraint(model, el, expr, pass);
    const open = asRead.result === 'unknown' ? undefined : boundToNone(model, el, expr);
    const judged: Judgement = open === undefined ? asRead : { result: 'unknown', message: `Could not evaluate: ${open}`, gap: false };
    // A violated `assert` over a `default` says why the default stood, and how to write the value it meant to give.
    const standing = judged.result === 'violated' ? standingFor(model, el) : undefined;
    const check: ConstraintCheck = {
      id: el.id,
      ownerId: el.ownerId,
      expression: expr,
      result: judged.result,
      message: standing !== undefined ? `${judged.message} — ${standing}` : judged.message,
      ...(judged.tie ? { tie: true as const } : {}),
      ...(judged.reads ? { reads: judged.reads } : {}),
      ...(judged.sides ? { sides: judged.sides } : {}),
    };
    yield;
    if (judged.gap) readThroughSpecialisers(model, el, expr, check, pass, groups);
    yield;
    readInContexts(model, el, expr, check, pass, groups);
    for (const c of pass.definitions.saidThrough(el.id)) readInContexts(model, c.el, c.said.text, check, pass, undefined, c);
    // A usage-owned relation's own row is its generic row; file each other
    // instance beside it (F7), no separate generic row.
    if (owned !== undefined && owned.expanded) {
      const rows = check.instances ?? [];
      rows.push(...groupInstanceRows(model, el, expr, pass, owned, false));
      check.instances = rows;
    }
    out.push(check);
  }
  // A part-valued binding no end of which stands for the other may carry a
  // value (equatedPartsRefusal): no row that may read one is decided, on any
  // surface. A row that abstains already keeps its sentence, unless it only lacks a value that a connection is
  // the reason for ({@link connectionRefusal}). Where listing
  // what may carry one threw (A.2.9), every row abstains as `internal`.
  yield;
  const internal = equatedPartsFailed(model);
  for (const c of out) {
    yield;
    const own = (c.result === 'unknown' ? connectionRefusal : equatedPartsRefusal)(model, c.id, c.expression);
    if (own !== undefined) {
      c.message = `Could not evaluate: ${[...(c.result === 'unknown' ? lackedBeside(model, c.id, c.message) : []), own].join('; ')}`;
      c.result = 'unknown';
      delete c.tie;
      delete c.reads;
      delete c.sides;
    }
    for (const i of c.instances ?? []) {
      if (i.result === 'unknown' && i.cause !== undefined) continue;
      const undecided = i.result === 'unknown';
      const each = (undecided ? connectionRefusal : equatedPartsRefusal)(model, c.id, i.expression ?? c.expression, { contextId: i.contextId, path: i.instance });
      if (each === undefined) continue;
      i.result = 'unknown';
      i.detail = `Could not evaluate: ${each}`;
      i.message = undecided ? instanceMessage(model, { result: 'unknown', message: i.detail, gap: false }, [], i.context, targetName(model, model.require(c.id)), i.expression ?? c.expression) : i.detail;
      if (internal) {
        i.abstention = 'internal';
        i.cause = 'internal';
      } else {
        delete i.abstention;
        delete i.cause;
      }
      delete i.reads;
      delete i.sides;
    }
  }
  // What bindings give two values has none ({@link valuesInDispute}).
  yield;
  const decided = out.flatMap((c) => {
    const el = model.get(c.id);
    if (el === undefined) return [];
    const here = c.result === 'unknown' ? [] : [{ row: c as ConstraintCheck | SpecialisationInstance, read: { el, expression: c.expression, said: c.result === 'satisfied' } }];
    return [...here, ...(c.instances ?? []).filter((i) => i.result !== 'unknown').map((i) => ({
      row: i as ConstraintCheck | SpecialisationInstance,
      read: { el: { ...el, ownerId: i.contextId }, expression: i.expression ?? c.expression, said: i.result === 'satisfied', ...(i.instance === undefined ? {} : { instance: i.instance }) },
    }))];
  });
  const disputes = valuesInDispute(model, decided.map((d) => d.read));
  decided.forEach(({ row }, k) => {
    const why = disputes[k];
    if (why === undefined) return;
    row.result = 'unknown';
    row.message = `Could not evaluate: ${why}`;
    delete row.reads;
    delete row.sides;
    if ('contextId' in row) {
      row.detail = row.message;
      row.abstention = 'two-values';
      row.cause = 'two-values';
    } else delete row.tie;
  });
  // A feature with no value that two asserted equations give two values (contradictedDefinitionRefusal): no
  // decided row that may read it, or a value tied to it, is decided — whichever equation is written first, the
  // equations' own rows included. A row that abstains already keeps its sentence. An instance row's cause is
  // `two-values` where the model states two (`differs`, or read apart: contradictedApart), none where this tool
  // cannot compare them, and, where listing them or reading the row against them threw (A.2.9), `internal`.
  const apart = contradictedApart(model, pass);
  for (const c of out) {
    yield;
    const own = c.result === 'unknown' ? undefined : contradictedDefinitionRefusal(model, c.id, c.expression);
    if (own !== undefined) {
      c.result = 'unknown';
      c.message = `Could not evaluate: ${own}`;
      delete c.tie;
      delete c.reads;
      delete c.sides;
    }
    for (const i of c.instances ?? []) {
      if (i.result === 'unknown') continue;
      const each = contradictedDefinitionRefusalOf(model, c.id, i.expression ?? c.expression, { contextId: i.contextId, path: i.instance });
      if (each === undefined) continue;
      i.result = 'unknown';
      i.message = `Could not evaluate: ${each.sentence}`;
      i.detail = i.message;
      const cause =
        each.verdict === 'failed'
          ? 'internal'
          : each.verdict === 'differs' || (each.set !== undefined && apart.has(each.set))
            ? 'two-values'
            : undefined;
      if (cause) {
        i.abstention = cause;
        i.cause = cause;
      } else {
        delete i.abstention;
        delete i.cause;
      }
      delete i.reads;
      delete i.sides;
    }
  }
  // A name a package head joins to an instance's standing value that an asserted relation contradicts, read per
  // instance or on a definition's own row (headStandsAgainstAbove, F0): the package's rows abstain on it already
  // (definedAgainstHead), and these read it as the package does — GH35's `cP in p1` at the 7 of `M == 7.0`, beside
  // p3's `:>> m = 5.0`. A row that abstains already keeps its sentence; a slot's own standing value is still read.
  // The predicate also holds where M is written with `=` and the assert is a violated check (GH110): such a row is
  // left unknown too, an abstention.
  for (const c of out) {
    yield;
    const names = relationNamesOf(c.expression);
    const el = model.get(c.id);
    const own =
      c.result === 'unknown' || el?.ownerId == null
        ? undefined
        : names.map((n) => headStandsAgainstAbove(model, el.ownerId!, n, true)).find((x) => x !== undefined);
    if (own !== undefined) {
      c.result = 'unknown';
      c.message = `Could not evaluate: ${own}`;
      delete c.tie;
      delete c.reads;
      delete c.sides;
    }
    for (const i of c.instances ?? []) {
      if (i.result === 'unknown') continue;
      const each = (i.expression === undefined ? names : relationNamesOf(i.expression))
        .map((n) => headStandsAgainstAbove(model, i.contextId, nameAtInstance(model, i.contextId, i.instance, n)))
        .find((x) => x !== undefined);
      if (each === undefined) continue;
      i.result = 'unknown';
      i.message = `Could not evaluate: ${each}`;
      i.detail = i.message;
      i.abstention = 'two-values';
      i.cause = 'two-values';
      delete i.reads;
      delete i.sides;
    }
  }
  yield;
  // A relation left undecided by a call this tool does not read says why it does not read it.
  for (const c of out) {
    const call = unreadCall(model, c.id);
    if (call === undefined) continue;
    for (const row of [c, ...(c.instances ?? [])]) if (row.result === 'unknown') row.message = `Could not evaluate: ${call}`;
    c.expression = shownOf(model, c.id, c.expression);
  }
  yield;
  out.push(...contradictions(model, pass));
  yield;
  out.push(...bindingConflicts(model, pass));
  yield;
  out.push(...definitionConflicts(model, apart));
  return out;
}

/**
 * One check per feature with no value that two asserted equations give two values where they meet ({@link
 * contradictedDefinitions}), anchored at the element they meet in, in a sentence that names every equation:
 * `violated` where two constants differ, or where the check's own evaluator reads two defining sides apart at the
 * model's values ({@link contradictedApart}) — an asserted equation is a fact of every instance it holds of, so the
 * model states both values, as a binding to two does ({@link bindingConflicts}) — and `unknown` where two cannot
 * be compared, or read alike. Its `id` is `<the feature's id>@<that element's id>`, its `expression` the equations
 * joined by `and`. Every reading of the feature is left undecided beside it ({@link contradictedDefinitionRefusal}):
 * the first equation written no longer defines it, and the others no longer read violated against it.
 */
function definitionConflicts(model: Model, apart: ReadonlyMap<ContradictedDefinition, readonly string[]>): ConstraintCheck[] {
  const { sets, failed } = contradictedDefinitions(model);
  if (failed !== undefined) return [];
  return sets.map((set) => {
    const read = apart.get(set);
    const sentence = contradictedDefinitionConflict(model, set, read);
    // A pair met by name only, over a name the context declares anew without `:>>` (G8C), is no contradiction this tool reads.
    const differs = set.hidden !== true && (set.verdict === 'differs' || read !== undefined);
    return {
      id: `${set.feature.id}@${set.context.id}`,
      ownerId: set.context.id,
      expression: set.sites.map((site) => equationText(site.equation).trim()).join(' and '),
      result: differs ? 'violated' : 'unknown',
      message: differs ? `Constraint violated: ${sentence}` : `Could not evaluate: ${sentence}`,
      conflict: 'equations' as const,
    };
  });
}

/** What the check's own evaluator reads one defining side of an `undecided` set at ({@link contradictedApart}). */
interface SideReading {
  value: number | boolean;
  exact?: Rational;
  dimension: Dimension;
  /** The quantity, where the side was read unit-aware. */
  quantity?: Quantity;
  /** The value as a sentence prints it: `19.62`, `50 [kg]`. */
  display: string;
  /** The side and its value as the sentence prints them: "`m * g` is 19.62". */
  shown: string;
}

/**
 * The `undecided` sets of {@link contradictedDefinitions} whose defining sides the check's own evaluator reads
 * apart at the model's values, each with what it reads every side at — the reading f1f5ca5 judged the later
 * equation against, made of every side, so that no order of the text decides it. Each side is read where its
 * names are read: unit-aware, in coherent SI (a bare number in the feature's declared kind, the bare-literal
 * contract), else — for a dimensionless feature and a side with no `[unit]` literal — by the scalar scope, which
 * reads a name a binding joins to a value (`a` of `bind a = K`). Two of one dimension differ when their exact
 * values differ, or, read only as doubles, when they differ beyond the tie rule ({@link withinTolerance}); two
 * Booleans when they differ. A side that reads no value, one of another dimension, one read only within the tie
 * rule, and one over a value another set leaves undecided ({@link contradictedSideReadsAnother}) decide nothing,
 * and the set stays `unknown`. No solver value is read (decision 3).
 */
function contradictedApart(model: Model, pass: ScalarPass): ReadonlyMap<ContradictedDefinition, readonly string[]> {
  const out = new Map<ContradictedDefinition, readonly string[]>();
  const { sets, failed } = contradictedDefinitions(model);
  if (failed !== undefined) return out;
  for (const set of sets) {
    if (set.verdict !== 'undecided') continue;
    try {
      const read = set.sites.map((site) => readSide(model, pass, set, site));
      const shown = new Map<number, string>();
      for (let i = 0; i < read.length; i++) {
        for (let j = 0; j < read.length; j++) {
          const [a, b] = [read[i], read[j]];
          if (i === j || !a) continue;
          if (b) {
            if (i < j && sidesDiffer(a, b)) {
              shown.set(i, a.shown);
              shown.set(j, b.shown);
            }
            continue;
          }
          // A side the readings above do not read (`a * 2.0` over `bind a = K`): the equation judged by the check
          // with the name it defines bound to the other side's reading, as f1f5ca5 judged the later equation
          // against the first — read where the pair meets: the element that writes it, or the context it is
          // inherited into (a binding there joins the names it reads, as a row read in that context reads it).
          const site = set.sites[j]!;
          const el = equationRecord(site.equation);
          const expr = equationText(site.equation);
          if (contradictedSideReadsAnother(model, set, site)) continue;
          // Nor one no surface reads (`L == 50.0` for `L : MassValue [g]`): judged, its number was 50 against 50 [g].
          const dotted = site.name.includes('.') ? site.name : undefined;
          if (equationDerivation(model, site.feature.id, expr, pass.memo, site.at, dotted).reason === 'declared-unit') continue;
          const reading: ElementRecord = site.at === el.ownerId ? el : { ...el, ownerId: site.at };
          const judged = judgeConstraint(model, reading, expr, pass, new Map([[site.name, boundOfReading(site.feature, a)]]));
          if (judged.result !== 'violated') continue;
          shown.set(i, a.shown);
          shown.set(j, `\`${expr.trim()}\` is false where ${site.name} is ${a.display}`);
        }
      }
      if (shown.size > 0) out.set(set, [...shown].sort(([x], [y]) => x - y).map(([, t]) => t));
    } catch {
      // A.2.9: a reading that throws reads nothing apart; the set stays `unknown`, its rows refused.
    }
  }
  return out;
}

/** Do two readings of {@link contradictedApart} differ? `false` where either is missing or they do not compare. */
function sidesDiffer(a: SideReading | undefined, b: SideReading | undefined): boolean {
  if (!a || !b) return false;
  if (typeof a.value === 'boolean' || typeof b.value === 'boolean') {
    return typeof a.value === 'boolean' && typeof b.value === 'boolean' && a.value !== b.value;
  }
  if (!dimEqual(a.dimension, b.dimension)) return false;
  if (a.exact && b.exact) return compareRationals(a.exact, b.exact) !== 0;
  return !withinTolerance(a.value, b.value as number);
}

/** A reading of {@link contradictedApart} as the value a binding gives the name an equation defines ({@link judgeConstraint}). */
function boundOfReading(feature: ElementRecord, r: SideReading): Bound {
  const exact = r.exact ? { exact: r.exact } : {};
  if (typeof r.value === 'boolean') return { featureId: feature.id, value: r.value };
  return {
    featureId: feature.id,
    value: r.value,
    ...exact,
    quantity: r.quantity ?? { magnitude: r.value, dimension: DIMENSIONLESS, ...exact },
  };
}

/** One defining side of `set`, read where its names are read ({@link contradictedApart}), or `undefined`. */
function readSide(
  model: Model,
  pass: ScalarPass,
  set: ContradictedDefinition,
  site: ContradictedDefinition['sites'][number],
): SideReading | undefined {
  if (contradictedSideReadsAnother(model, set, site)) return undefined;
  const expr = equationText(site.equation);
  // The defining side as written: the one across the first `==` (or `=`) from the name it defines.
  const text = expr.trim();
  const eq = /==|(?<![<>!=])=(?!=)/.exec(text);
  const side = eq ? (site.equation.left ? text.slice(eq.index + eq[0].length) : text.slice(0, eq.index)).trim() : text;
  const shown = (v: SideReading['value'], q?: Quantity): { display: string; shown: string } => {
    const d = displayOf({ featureId: site.feature.id, value: v, ...(q ? { quantity: q } : {}) });
    const display = `${String(d.value)}${d.unit ? ` [${d.unit}]` : ''}`;
    return { display, shown: `\`${side}\` is ${display}` };
  };
  const d = equationDerivation(model, site.feature.id, expr, pass.memo, site.at, site.name.includes('.') ? site.name : undefined);
  if (d.q) {
    const v = siValue(d.q);
    if (v === undefined || !Number.isFinite(v)) return undefined;
    const exact = siExact(d.q);
    return { value: v, ...(exact ? { exact } : {}), dimension: d.q.dimension, quantity: d.q, ...shown(v, d.q) };
  }
  if (typeof d.b === 'boolean') return { value: d.b, dimension: DIMENSIONLESS, ...shown(d.b) };
  // The scalar scope is unit-blind: it stands in only where the feature and the side are dimensionless.
  if (site.equation.literals.size > 0) return undefined;
  const kind = quantityKindOf(model, site.feature.id);
  if (kind.dimension && !dimEqual(kind.dimension, DIMENSIONLESS)) return undefined;
  const { chosen } = chooseDefinition(
    pass.inFlight,
    site.feature.id,
    [site.equation],
    (equation) => byEquation(model, site.at, site.feature, site.name, equation, pass),
    (a) => ({ answered: a.value !== undefined, deep: a.deep === true, contact: a.contact, cause: a.cause }),
  );
  if (!chosen || chosen.deep || chosen.contact) return undefined;
  const v = chosen.value;
  if (typeof v === 'boolean') return { value: v, dimension: DIMENSIONLESS, ...shown(v) };
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
  return { value: v, ...(chosen.exact ? { exact: chosen.exact } : {}), dimension: DIMENSIONLESS, ...shown(v) };
}

/** The id of the worklist row that reads the relation there. */
export const checkRowId = (c: Pick<ConstraintCheck, 'id'>, i: Pick<SpecialisationInstance, 'instance' | 'contextId' | 'through'>): string =>
  [`${c.id}@${i.instance ?? i.contextId}`, ...(i.through ?? [])].join('/');

/**
 * The checks of a sweep by the id a worklist row carries: a constraint's own
 * by its element id, and its reading in a context ({@link readInContexts}) by
 * `<id>@<context id>` — the id of the worklist row that reads it there
 * (`Obligation.instance` of ./obligations) — and a group's instance row (F7)
 * by `<id>@<instance path>`, and also by `<id>@<element id>` where the
 * instance is that element's own ({@link SpecialisationInstance.elementId}):
 * the row the obligations lane files for that element's context, when the
 * run's goal budget leaves the group's rows unfiled. What the literal and SMT
 * engines look a row's numeric reading up in.
 */
export function checksByRow(checks: readonly ConstraintCheck[]): Map<ElementId, ConstraintCheck> {
  const out = new Map<ElementId, ConstraintCheck>();
  for (const c of checks) {
    out.set(c.id, c);
    for (const i of c.instances ?? []) {
      const id = checkRowId(c, i);
      const row: ConstraintCheck = {
        id,
        ownerId: i.contextId,
        expression: i.expression ?? c.expression,
        result: i.result,
        message: i.detail ?? i.message,
        ...(i.reads ? { reads: i.reads } : {}),
        ...(i.sides ? { sides: i.sides } : {}),
        ...(i.cause !== undefined ? { cause: i.cause } : {}),
      };
      out.set(id, row);
      if (i.elementId !== undefined && !out.has(`${c.id}@${i.elementId}`)) out.set(`${c.id}@${i.elementId}`, row);
    }
  }
  return out;
}

/**
 * The element a per-instance finding is anchored at (C.1's anchor rule; H6a):
 * the instance's own anchor where its row set one ({@link instanceAnchor}: a
 * group's instance, a context a binding carries), else its feature when that is
 * user-written and not implicit, else the outermost non-generic user usage on
 * the feature's owner chain, else the relation itself. Never an implicit
 * element (validate.ts drops them) and never a library one (load.ts drops
 * them): both leave a finding with no source span to point at.
 */
export function anchorFor(model: Model, check: ConstraintCheck, inst: SpecialisationInstance): ElementId {
  if (inst.anchorId !== undefined) return inst.anchorId;
  const f = model.get(inst.featureId);
  // Asked at a place, of a `satisfy` written in a type: that is the line to look at.
  if (f?.attrs.isAtPlace === true) return f.id.split('::at::')[0]!;
  if (f && f.attrs.isLibrary !== true && f.attrs.implicit !== true) return inst.featureId;
  let cur = f ?? model.get(inst.contextId);
  while (cur && (cur.attrs.isLibrary === true || cur.attrs.implicit === true)) {
    cur = cur.ownerId != null ? model.get(cur.ownerId) : undefined;
  }
  return cur ? cur.id : check.id;
}

/** Whether a value's text is one number as written (`50.0`), not an expression over other features. */
function isNumberLiteral(text: unknown): boolean {
  return typeof text === 'string' && /^[-+]?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(text.trim());
}

/** {@link isNumberLiteral}, or one number written in a unit (`20.0 [kg]`). */
function isQuantityLiteral(text: unknown): boolean {
  return typeof text === 'string' && isNumberLiteral(text.replace(/\s*\[[^\]]*\]\s*$/, ''));
}

/**
 * The read whose value breaks a violated relation at an instance (PI-2): one
 * that makes the relation hold when it alone is put back to the value the
 * relation's own context gives it — the
 * difference, where `load + extra <= 10.0` reads `load = 2` from one binding
 * and `extra = 20` from another (`load` put back to 1 still misses). Read in
 * the scalar scope the judgement itself used, where that reproduces the
 * verdict; where a value is a quantity in a unit, in the unit-aware reading
 * that decided it ({@link quantityBreak}); `undefined` otherwise (and where it
 * throws), when the finding keeps naming the first read a binding carried. With `ownElement`, a value the instance's own element redefines as a number
 * may be named although no read lists it: the result is then a read the row does not
 * list (`redefined`), so a caller finds it by its `featureId`, not among `reads`.
 */
function breakingRead(model: Model, own: ElementRecord, reading: ElementRecord, expr: string, pass: ScalarPass, inst: string | undefined, judged: Judgement, ownElement = false): InstanceRead | undefined {
  const reads = judged.reads;
  if (judged.result !== 'violated' || reads === undefined || reads.length === 0) return undefined;
  try {
    if (judged.sides !== undefined || reads.some((r) => typeof r.value !== 'number' || r.si === true || r.unit !== undefined)) {
      if (judged.requote === undefined) return undefined;
      const read = quantityBreak(model, own, judged.requote, reads);
      if (read !== undefined || !ownElement || reading.ownerId == null || judged.quote === undefined) return read;
      // A redefined quantity no read lists (`:>> extra = 20.0 [kg]`), as for numbers below: named where the
      // reading read the very quantity the line states (one written as a number in a unit; a derived one is
      // not compared, so not named) and putting it back to the relation's own quantity holds the reading.
      const { requote, quote } = judged;
      const opts: ConstraintQuantityOptions = readsPerInstance(model) ? { instances: true } : {};
      return redefinedBreak(model, reading.ownerId, expr, pass, reads, (name, stated, text) => {
        const read = quote(name);
        const written = isQuantityLiteral(text) ? evaluateQuantity(model, stated.id) : undefined;
        if (read === undefined || written === undefined || read.unit === undefined || read.magnitude !== written.magnitude || read.unit !== written.unit) return undefined;
        const there = quantityOf(model, own, name, opts);
        return there !== undefined && requote((n) => (n === name ? there : undefined)) === 'satisfied' ? { value: read.magnitude, unit: read.unit } : undefined;
      });
    }
    const node = parseExpr(expr);
    const here = combinedScope(model, reading, pass, inst);
    const base = evaluate(node, here);
    if (!('value' in base) || base.value !== false) return undefined;
    const there = combinedScope(model, own, pass);
    const mends = (name: string): boolean => {
      const put = evaluate(node, (n) => (n === name ? there(n) : here(n)));
      return 'value' in put && put.value === true;
    };
    const read = reads.find((r) => mends(r.path));
    if (read !== undefined || !ownElement || reading.ownerId == null) return read;
    // No read mends it: a value the instance's own element redefines (`part :>> p { attribute :>> extra =
    // 20.0; }`), which no binding carries and no read lists, may. It is named by the redefinition that
    // states it, which is the instance's own line (194); the row's `reads` stay as the engines read them.
    // A derived value (`5.0 * K`) is the stated one where its text, read where it is stated, gives the value read.
    return redefinedBreak(model, reading.ownerId, expr, pass, reads, (name, stated, text) => {
      const value = here(name);
      if (typeof value !== 'number' || !mends(name)) return undefined;
      if (isNumberLiteral(text)) return value === stated.attrs.value ? { value } : undefined;
      const at = stated.ownerId != null ? model.get(stated.ownerId) : undefined;
      const own = at !== undefined ? evaluate(parseExpr(text), combinedScope(model, at, pass)) : undefined;
      return own !== undefined && 'value' in own && own.value === value ? { value } : undefined;
    });
  } catch {
    return undefined;
  }
}

/**
 * {@link breakingRead} of a violated relation the unit-aware reading decided
 * (a read in a unit, an SI figure, sides): the first read that, put back to the
 * quantity the relation's own context gives it, makes the same reading hold.
 * Only where the reading, read again, is still violated; an `unknown` (an
 * offset unit put back, a name with no quantity there) never mends.
 */
function quantityBreak(model: Model, own: ElementRecord, requote: NonNullable<Judgement['requote']>, reads: readonly InstanceRead[]): InstanceRead | undefined {
  if (requote(() => undefined) !== 'violated') return undefined;
  const opts: ConstraintQuantityOptions = readsPerInstance(model) ? { instances: true } : {};
  return reads.find((r) => {
    const there = quantityOf(model, own, r.path, opts);
    return there !== undefined && requote((n) => (n === r.path ? there : undefined)) === 'satisfied';
  });
}

/**
 * The redefined value {@link breakingRead} names where no read mends the relation (194): a name the relation
 * reads that no read lists, stated by a user member inside the instance's own element (`root`), whose stated
 * text reads no name a read lists (else the read, not the line, is the change). `holds` gives the value the
 * relation read, where it is the stated one and putting it back mends the relation; a derived value keeps its
 * stated text (`5.0 * K`) for the message.
 */
function redefinedBreak(
  model: Model,
  root: ElementId,
  expr: string,
  pass: ScalarPass,
  reads: readonly InstanceRead[],
  holds: (name: string, stated: ElementRecord, text: string) => { value: number; unit?: string } | undefined,
): InstanceRead | undefined {
  const definitions = pass.definitions;
  const inside = (el: ElementRecord): boolean => {
    for (let cur: ElementRecord | undefined = el; cur; cur = cur.ownerId != null ? model.get(cur.ownerId) : undefined) {
      if (cur.id === root) return true;
    }
    return false;
  };
  for (const name of namesIn(expr)) {
    if (reads.some((r) => r.path === name)) continue;
    const d = definitions.denote(root).get(name);
    const stated = d !== undefined ? definitions.carrier(d.reader, d.feature) : undefined;
    if (stated === undefined || stated.attrs.isLibrary === true || stated.attrs.implicit === true || !inside(stated) || !hasStatedValue(model, stated)) continue;
    const text = typeof stated.attrs.valueText === 'string' ? stated.attrs.valueText : stated.attrs.value;
    if (typeof text !== 'string' || namesIn(text).some((n) => reads.some((r) => r.path === n))) continue;
    const held = holds(name, stated, text);
    if (held === undefined) continue;
    return {
      path: name,
      featureId: stated.id,
      symbol: definitions.qualifiedNameOf(stated.id),
      value: held.value,
      ...(held.unit !== undefined ? { unit: held.unit } : {}),
      ...(isQuantityLiteral(text) ? {} : { text: text.trim() }),
      redefined: true,
    };
  }
  return undefined;
}

/** What {@link breakingRead} depends on in a violated row: its reads' names, values and units, and where the relation is read. */
function breakKey(judged: Judgement, readIn: ElementId | undefined): string {
  const reads = (judged.reads ?? []).map((r) => `${r.path}=${String(r.value)}${r.unit ?? ''}${r.si === true ? '!' : ''}`);
  return `${readIn ?? ''}\u0000${judged.sides !== undefined ? 'q' : ''}${reads.join('\u0000')}`;
}

/**
 * The anchor an instance's row sets (C.1's anchor rule, PI-2), so its finding
 * points at the line that makes the instance differ, never at the usage every
 * instance shares. The instance's own elements are the user usages and
 * definitions on its path whose own instance is that step of it (q1 for
 * `q1::p`, Q2 for Q2's own `Q2::p`; `own`, the instance's own element, where
 * it has one); never a package, which every instance in it shares. The
 * anchor is (1) the member of one of them stating the value a binding
 * carries into the instance — the value source
 * a read names (q1's `attribute :>> L = 50.0` for `P::c in q1::p`), where
 * that member's own value is the one read, or else the component's single
 * stated member written in one of them ({@link DefiningEquations.statedMember}:
 * where the relation reads a value derived from the bound one, h2c's `p.m2 =
 * 10.0 - load`, or one the instance's own binding holds, A4's q2's `E`), or the
 * redefinition stating a value that breaks the relation and no binding carries
 * (q2's `attribute :>> extra = 20.0`, {@link SpecialisationInstance.redefined}), or
 * the one member of them stating a number that a derived breaking value reads,
 * where no other number it reads is a redefinition outside them (M7's q2's `attribute :>> K = 25.0` under Q's
 * `L = 2.0 * K`; not m7j's J beside Q2's K); else
 * (2) the element the instance is read in (`readIn`: q2's `part :>> p { … }`,
 * Q2's `part :>> p : P2`); else (3) the innermost of its own elements (r1, where r1 sets the K a bound L derives from;
 * `sys::r1`'s r1, not the `sys` its siblings share); else (4) `own` itself, a
 * context that is no usage (`part def Q2 :> Q`). Never an implicit or a library
 * element; `undefined` where none is found, or where working it out throws
 * (A.2.9: the anchor never costs the row), and {@link anchorFor} takes its
 * later steps.
 */
function instanceAnchor(
  model: Model,
  definitions: DefiningEquations,
  inst: string,
  names: readonly string[],
  reads: readonly InstanceRead[] | undefined,
  readIn: ElementId | undefined,
  own: ElementId | undefined,
  mends = true,
): { id: ElementId; shared?: true } | undefined {
  try {
    const user = (el: ElementRecord | undefined): el is ElementRecord =>
      el !== undefined && el.attrs.isLibrary !== true && el.attrs.implicit !== true;
    const frames = [...(definitions.framesAbove(inst) ?? []), ...(own !== undefined ? [{ instance: inst, reader: own }] : [])];
    const mine = frames.filter(({ instance, reader }) => {
      const el = model.get(reader);
      const owns = el !== undefined && (isUsage(el.eClass) || (isDefinition(el.eClass) && el.eClass !== 'Package' && el.eClass !== 'LibraryPackage'));
      return user(el) && owns && definitions.instanceNameOf(el.id) === instance;
    });
    // The value the breaking read names is one the instance's own element redefines (194): that redefinition.
    const redefined = reads?.length === 1 && reads[0]!.redefined === true ? model.get(reads[0]!.featureId) : undefined;
    if (user(redefined)) return { id: redefined.id };
    const sources = (reads ?? []).flatMap((r) => (r.via !== undefined ? [r.via.sourceSymbol] : []));
    for (const source of sources) {
      // The member the source symbol names, from the innermost own usage it is spelled under.
      for (let k = mine.length - 1; k >= 0; k--) {
        const { instance, reader } = mine[k]!;
        if (source === instance || !spellsInstance(source, instance)) continue;
        const d = definitions.denote(reader).get(source.slice(instance.length + 2).split('::').join('.'));
        const stated = d ? definitions.carrier(d.reader, d.feature) : undefined;
        if (user(stated) && definitions.qualifiedNameOf(stated.id) === source) return { id: stated.id };
      }
      // The only value read is a literal an element every instance of a definition shares states (`R::q::L
      // = 50.0` for r1's q and r2's): no own element spells its source, and the line to change is that one.
      // A group row takes it only where putting that read back mends the relation (`mends`, {@link breakingRead}):
      // one that fails for another reason too (a default) is not broken by that line, and keeps its own finding.
      const only = mends && reads?.length === 1 ? reads[0]!.via : undefined;
      for (let k = frames.length - 1; only?.sourceSymbol === source && k >= 0; k--) {
        const reader = model.get(frames[k]!.reader);
        const shared = reader !== undefined ? definitions.instanceNameOf(reader.id) : undefined;
        if (!user(reader) || shared === undefined || mine.some((m) => m.reader === reader.id) || source === shared || !spellsInstance(source, shared)) continue;
        const d = definitions.denote(reader.id).get(source.slice(shared.length + 2).split('::').join('.'));
        const stated = d ? definitions.carrier(d.reader, d.feature) : undefined;
        if (user(stated) && definitions.qualifiedNameOf(stated.id) === source && only.sourceValue === stated.attrs.value && isNumberLiteral(stated.attrs.valueText)) {
          return { id: stated.id, shared: true };
        }
      }
    }
    // The value that breaks it is derived (`L = 2.0 * K`, which no member of the instance states, M7's and PB's): the one
    // member the instance's own elements state of what that value reads (q2's `:>> K = 25.0`), the instance's own
    // changing line — where it is the only one (193). Only where putting the read back mends the relation.
    const one = mends && reads?.length === 1 ? reads[0]! : undefined;
    const owned = new Set(mine.map((m) => m.reader));
    const inOwn = (f: ElementRecord): boolean => {
      for (let cur: ElementRecord | undefined = f; cur; cur = cur.ownerId != null ? model.get(cur.ownerId) : undefined) {
        if (owned.has(cur.id)) return true;
      }
      return false;
    };
    // The stated numbers a source's value reads, from the innermost own element spelling it; `undefined` where none does.
    // A number the parser kept no lexeme for (`5.5`, which prints as it reads) is a literal too.
    const inputsOf = (sourceSymbol: string): ElementRecord[] | undefined => {
      for (let k = mine.length - 1; k >= 0; k--) {
        const { instance, reader } = mine[k]!;
        if (sourceSymbol === instance || !spellsInstance(sourceSymbol, instance)) continue;
        const d = definitions.denote(reader).get(sourceSymbol.slice(instance.length + 2).split('::').join('.'));
        if (!d) continue;
        return definitions
          .dependencies(d.reader, d.feature)
          .map((id) => model.get(id))
          .filter((f): f is ElementRecord => user(f) && hasStatedValue(model, f) && (isNumberLiteral(f.attrs.valueText) || (f.attrs.valueText === undefined && typeof f.attrs.value === 'number')));
      }
      return undefined;
    };
    // A breaking read no binding carries, whose value its definition derives from names a binding does carry
    // (PB's `m2 = 10.0 - load`, its `load` bound to R's `L = 2.0 * K`): those bindings' sources, read as a
    // carried read's source is. Only where the derived line is a declaration outside the instance's own
    // elements (what the relation's own context reads too), every name it reads is bound, and no source is a
    // redefinition outside them; else none (193).
    const derivedSources = (read: InstanceRead): string[] | undefined => {
      const at = read.symbol.lastIndexOf('::');
      if (at < 0) return undefined;
      for (let k = mine.length - 1; k >= 0; k--) {
        const { instance, reader } = mine[k]!;
        if (read.symbol === instance || !spellsInstance(read.symbol, instance)) continue;
        const d = definitions.denote(reader).get(read.symbol.slice(instance.length + 2).split('::').join('.'));
        if (!d) continue;
        const carrier = definitions.carrier(d.reader, d.feature);
        const text = typeof carrier.attrs.valueText === 'string' ? carrier.attrs.valueText : carrier.attrs.value;
        if (!user(carrier) || inOwn(carrier) || !hasStatedValue(model, carrier) || typeof text !== 'string' || isNumberLiteral(text)) return undefined;
        if (redefinedClosure(model, carrier).length > 0) return undefined;
        const names = namesIn(text);
        const out: string[] = [];
        for (const n of names) {
          if (!definitions.denote(d.reader).has(n)) return undefined;
          const src = boundSourceIn(model, `${read.symbol.slice(0, at)}::${n.split('.').join('::')}`);
          if (src === undefined || 'abstain' in src) return undefined;
          const sd = definitions.denote(src.root).get(src.via.source);
          if (!sd) return undefined;
          const stated = definitions.carrier(sd.reader, sd.feature);
          if (!inOwn(stated) && redefinedClosure(model, stated).length > 0) return undefined;
          out.push(definitions.symbolOf(sd));
        }
        return out.length > 0 ? out : undefined;
      }
      return undefined;
    };
    const sourcesRead = one === undefined ? undefined : one.via !== undefined ? [one.via.sourceSymbol] : derivedSources(one);
    const inputs = sourcesRead?.map(inputsOf);
    if (inputs !== undefined && inputs.length > 0 && inputs.every((s) => s !== undefined)) {
      const states = inputs.flat();
      // Another stated input that is a redefinition outside the instance's own elements (Q2's `:>> K = 25.0`
      // beside the instance's own `J`) may be what breaks it: the own line is not shown to be the cause (m7j).
      // A declaration nothing redefines (Q's `J default = 0.0`) is what the relation's own context reads too.
      if (!states.some((f) => !inOwn(f) && redefinedClosure(model, f).length > 0)) {
        const ids = [...new Set(states.filter(inOwn).map((f) => f.id))];
        if (ids.length === 1) return { id: ids[0]! };
      }
      // No own element states an input, and the one input in force (Q's `K default = 0.5` being redefined) is a
      // redefinition a definition's usage states, on a frame every instance typed by it shares (R's q `:>> K =
      // 5.5` under Q's `L = 2.0 * K`, for r1's q and r2's): that line, the one cause of each of their findings,
      // which {@link instanceRollup} folds as it does the shared literal above (193).
      const hidden = new Set(states.flatMap((f) => redefinedClosure(model, f).map((g) => g.id)));
      const live = [...new Set(states.filter((f) => !hidden.has(f.id)))];
      const onShared = (f: ElementRecord): boolean => {
        for (let cur: ElementRecord | undefined = f; cur; cur = cur.ownerId != null ? model.get(cur.ownerId) : undefined) {
          const id = cur.id;
          const el = cur;
          const frame = isUsage(el.eClass) || (isDefinition(el.eClass) && el.eClass !== 'Package' && el.eClass !== 'LibraryPackage');
          if (frame && user(el) && !owned.has(id) && frames.some((fr) => fr.reader === id)) return true;
        }
        return false;
      };
      if (live.length === 1 && !states.some(inOwn) && redefinedClosure(model, live[0]!).length > 0 && onShared(live[0]!)) return { id: live[0]!.id, shared: true };
    }
    // No read names a source of its own: the stated member, from the innermost own element, the names
    // spelled from it and only its own paths read.
    for (let k = frames.length - 1; k >= 0; k--) {
      const frame = frames[k]!;
      if ((frame.reader !== own && !mine.includes(frame)) || !spellsInstance(inst, frame.instance)) continue;
      const at = frame.instance === inst ? '' : `${inst.slice(frame.instance.length + 2).split('::').join('.')}.`;
      const stated = definitions.statedMember(frame.reader, names.map((n) => at + n), at);
      if (user(stated)) return { id: stated.id };
    }
    if (readIn !== undefined && user(model.get(readIn))) return { id: readIn };
    const innermost = mine[mine.length - 1]?.reader ?? (own !== undefined && user(model.get(own)) ? own : undefined);
    return innermost !== undefined ? { id: innermost } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The anchor of a violated context row no binding carries (a target's, `target-by-specialisation`), where the
 * feature it would point at is a line a definition states for every usage it types (P2's `:>> load = 5.0`
 * under q2's `part :>> p : P2 { attribute :>> extra = 12.0; }`): the context itself, its innermost own element,
 * naming nothing. `undefined` (the feature, as before) where that feature lies inside the context or inside a
 * usage (the satisfier's own redefinition, read through a subject), or where the context is no user usage or
 * definition of its own.
 */
function sharedFeatureAnchor(model: Model, x: ElementRecord, featureId: ElementId | undefined): ElementId | undefined {
  const frame = (el: ElementRecord): boolean =>
    isUsage(el.eClass) || (isDefinition(el.eClass) && el.eClass !== 'Package' && el.eClass !== 'LibraryPackage');
  if (featureId === undefined || x.attrs.isLibrary === true || x.attrs.implicit === true || !frame(x)) return undefined;
  const f = model.get(featureId);
  for (let cur = f?.ownerId != null ? model.get(f.ownerId) : undefined; cur; cur = cur.ownerId != null ? model.get(cur.ownerId) : undefined) {
    if (cur.id === x.id || isUsage(cur.eClass)) return undefined;
    if (frame(cur)) return x.id;
  }
  return undefined;
}

/** One row of {@link instanceRollup}: a finding the rule and the app's Check format identically. */
export interface InstanceRollupRow {
  /** Where the row points — the relation for a roll-up, the anchor rule otherwise. */
  elementId: ElementId;
  severity: 'warning' | 'info';
  /** What the readings the row is about came to, by the worst of them. */
  result: ConstraintCheck['result'];
  message: string;
  /** On the roll-up row: the counts, with the first few violated paths listed. */
  instances?: InstanceCounts & { listed: string[] };
  /** On a single-instance row: the instance it names. */
  instance?: string;
  /** The relation this row is about (its qualified name). */
  relation?: string;
}

/** The worst of what the instances came to. */
const resultOfCounts = (c: InstanceCounts): ConstraintCheck['result'] => (c.violated > 0 ? 'violated' : c.unknown + c.unread > 0 ? 'unknown' : 'satisfied');

/** Split a group's instances into the four C.2 counts, `unread` being the past-cap tail. */
function countInstances(insts: readonly SpecialisationInstance[]): InstanceCounts {
  const c: InstanceCounts = { total: insts.length, generic: 0, satisfied: 0, violated: 0, unknown: 0, unread: 0 };
  for (const i of insts) {
    if (i.generic === true) c.generic += 1;
    if (i.result === 'satisfied') c.satisfied += 1;
    else if (i.result === 'violated') c.violated += 1;
    else if (i.abstention === 'past-cap' || i.abstention === 'not-enumerated') c.unread += 1;
    else c.unknown += 1;
  }
  return c;
}

/** The instance an instance row names, in the order the messages print it. */
function instanceLabel(inst: SpecialisationInstance): string {
  return inst.instance ?? inst.readAs ?? inst.context;
}

/**
 * A path as a sentence prints it: a segment holding ` in ` or `@` is quoted
 * (`A::'x in y'::p`), since the sentences join a relation and an instance with
 * ` in ` and the row ids join them with `@` (PI-11).
 */
export function quotePath(path: string): string {
  return path
    .split('::')
    .map((seg) => (/ in |@/.test(seg) && !/^'.*'$/.test(seg) ? `'${seg.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'` : seg))
    .join('::');
}

/** A dot-joined source path (`q1.L`) as a sentence prints it: each segment quoted as {@link quotePath} does. */
function quoteSourcePath(path: string): string {
  return path.split('.').map(quotePath).join('.');
}

/** The cause of an `unknown` reading in a sentence (A.9): the words a finding gives for `cause` (PI-6, PI-12). */
export function causeWords(cause: InstanceAbstention | undefined): string {
  switch (cause) {
    case 'free':
      return 'no bound feature has a value';
    case 'defaults-differ':
      return 'defaults differ';
    case 'held-elsewhere':
      return 'held by a binding elsewhere';
    case 'two-values':
      // A binding that joins two values, or two enclosing asserted equations: the model states two either way.
      return 'the model states two values for it';
    case 'enclosing-assert':
      return 'an enclosing assert constrains it';
    case 'past-cap':
      return 'more instances than the tool reads';
    case 'not-enumerated':
      return 'the tool cannot enumerate it per instance';
    case 'internal':
      return 'the reading failed';
    default:
      return 'for another reason';
  }
}

/** Whether a row is counted `unread` (a cap or the coverage guard) rather than `unknown`. */
function isUnread(i: SpecialisationInstance): boolean {
  return i.result === 'unknown' && (i.abstention === 'past-cap' || i.abstention === 'not-enumerated');
}

/**
 * C.3's `({cause}: {path})` of a roll-up's `could not be read in {u}`: the
 * unknown instances by cause, at most three causes, each with its first path.
 */
function unknownClause(rows: readonly SpecialisationInstance[]): string {
  const first = new Map<string, string>();
  for (const i of rows) {
    if (i.result !== 'unknown' || isUnread(i)) continue;
    const kind = i.cause ?? i.abstention;
    // A row with no kind gives the cause in its own sentence.
    const words = kind !== undefined ? causeWords(kind) : (i.detail ?? i.message).replace(/^Could not evaluate: /, '');
    if (!first.has(words)) first.set(words, quotePath(instanceLabel(i)));
  }
  const shown = [...first].slice(0, 3).map(([words, path]) => `${words}: ${path}`);
  if (first.size > 3) shown.push('\u2026');
  return shown.join('; ');
}

/** C.3's `({cap})` of a roll-up's `not read in {r}`: the caps the unread instances met, at most three. */
function capClause(rows: readonly SpecialisationInstance[]): string {
  const caps = new Set<string>();
  for (const i of rows) {
    if (!isUnread(i)) continue;
    if (i.unread) caps.add(i.unread.cap);
    else if (i.abstention === 'past-cap') {
      // The cap's own sentence ends the row's (`… is not read in {I}: a binding of this model holds in more than 4,096 contexts`).
      const why = (i.detail ?? i.message).replace(/^Could not evaluate: /, '');
      const at = why.lastIndexOf(': ');
      caps.add(at >= 0 ? why.slice(at + 2) : why);
    } else caps.add(causeWords(i.abstention));
  }
  const shown = [...caps].slice(0, 3);
  if (caps.size > 3) shown.push('\u2026');
  return shown.join('; ');
}

/** A count as the cap sentences beside it print theirs (`4,096`). */
const num = (n: number): string => n.toLocaleString('en');

/** The counts of a roll-up as C.3 words them, after the head: `violated in v (…), holds in s, could not be read in u (…); not read in r (…)`. */
function countsSentence(counts: InstanceCounts, listed: readonly string[], rows: readonly SpecialisationInstance[], atLeast = false): string {
  const parts: string[] = [];
  if (counts.violated > 0) parts.push(`violated in ${num(counts.violated)} (${listed.map(quotePath).join(', ')}${counts.violated > listed.length ? ', \u2026' : ''})`);
  if (counts.satisfied > 0) parts.push(`holds in ${num(counts.satisfied)}`);
  if (counts.unknown > 0) parts.push(`could not be read in ${num(counts.unknown)} (${unknownClause(rows)})`);
  const body = parts.join(', ');
  return counts.unread > 0 ? `${body}${body ? '; ' : ''}not read in ${atLeast ? 'at least ' : ''}${num(counts.unread)} (${capClause(rows)})` : body;
}

/** Past this many contexts (or usages) of one relation, its findings fold into one per result (C.2). */
export const TARGET_CONTEXT_FOLD = 20;

/** A group lists at most this many of its violated instances, in instance order (C.2). */
const MAX_LISTED_VIOLATED = 5;

/** The source order of an element — its index in the model's parse-order walk. */
export function sourceOrder(model: Model): Map<ElementId, number> {
  const order = new Map<ElementId, number>();
  let i = 0;
  for (const el of model.all()) order.set(el.id, i++);
  return order;
}

/**
 * The per-instance findings of one check (C.2/C.3), shared by the 27th rule
 * and the app's Check (F6): element-context rows read through a binding
 * (`via`) are one finding each in their own words, past
 * {@link TARGET_CONTEXT_FOLD} of them one per result; an expanded group (F7)
 * of two or more instances is one roll-up finding per usage — a warning when
 * any instance is violated, else info — and past {@link TARGET_CONTEXT_FOLD}
 * usages of one relation the roll-ups fold into one (PI-4). Every group, one
 * of a single instance too (PI-1), gives at most five violated-instance
 * findings, in instance order. Satisfied instances are counted, never listed;
 * a group of one whose instance could not be read is one info finding, in that
 * row's sentence. The generic rows are the groups' own (PI-5): the target rule
 * leaves them to this one.
 */
export function instanceRollup(model: Model, check: ConstraintCheck): InstanceRollupRow[] {
  const insts = check.instances ?? [];
  if (insts.length === 0) return [];
  const relation = effectiveQualifiedName(model, check.id);
  const rel = quotePath(relation);
  const via = insts.filter((i) => i.via === true && i.instance === undefined);
  const group = insts.filter((i) => i.instance !== undefined || i.generic === true);
  const out: InstanceRollupRow[] = [];
  // A group left unexpanded past an instance cap: its instances are all `unread` (PI-7).
  for (const inst of insts) {
    if (inst.unread === undefined) continue;
    const counts: InstanceCounts = {
      total: inst.unread.count, generic: 0, satisfied: 0, violated: 0, unknown: 0, unread: inst.unread.count,
      ...(inst.unread.atLeast === true ? { atLeast: true as const } : {}),
    };
    out.push({
      elementId: check.id,
      severity: 'info',
      result: 'unknown',
      message: `${rel} (${check.expression}) read per instance in ${quotePath(inst.qualifiedName)}: ${countsSentence(counts, [], [inst], inst.unread.atLeast === true)}`,
      instances: { ...counts, listed: [] },
      relation,
    });
  }
  if (via.length <= TARGET_CONTEXT_FOLD) {
    for (const inst of via) {
      out.push({
        elementId: anchorFor(model, check, inst),
        severity: inst.result === 'violated' ? 'warning' : 'info',
        result: inst.result,
        message: inst.message,
        instance: instanceLabel(inst),
        relation,
      });
    }
  } else {
    out.push(...foldViaRows(model, check, via, relation));
  }
  // One group per usage: its rows share the usage's name (`context`).
  const byUsage = new Map<string, SpecialisationInstance[]>();
  for (const i of group) {
    const list = byUsage.get(i.context);
    if (list) list.push(i);
    else byUsage.set(i.context, [i]);
  }
  const usages = [...byUsage.values()];
  if (usages.length > TARGET_CONTEXT_FOLD) {
    // Past twenty usages the relation is one finding, listing the first five
    // usages and the first five violated instances (PI-4).
    const counts = countInstances(group);
    const violated = group.filter((i) => i.result === 'violated');
    const listed = violated.slice(0, MAX_LISTED_VIOLATED).map(instanceLabel);
    out.push({
      elementId: check.id,
      severity: counts.violated > 0 ? 'warning' : 'info',
      result: resultOfCounts(counts),
      message: foldedRollupMessage(rel, check.expression, [...byUsage.keys()], counts, listed, group),
      instances: { ...counts, listed },
      relation,
    });
    for (const [inst, same] of foldSharedCause(model, check, violated).slice(0, MAX_LISTED_VIOLATED)) out.push(violatedInstanceRow(model, check, relation, inst, same));
    return out;
  }
  for (const rows of usages) {
    const violated = rows.filter((i) => i.result === 'violated');
    if (rows.length >= 2) {
      const counts = countInstances(rows);
      const listed = violated.slice(0, MAX_LISTED_VIOLATED).map(instanceLabel);
      const generic = rows.find((i) => i.generic === true);
      // The generic row is the usage's own instance: `({D}'s own)` names the
      // element that OWNS the usage (Q, not its part p), so "Q's own p".
      const genericOwner = generic ? model.get(generic.contextId)?.ownerId : undefined;
      const definition = genericOwner != null ? effectiveQualifiedName(model, genericOwner) : '';
      out.push({
        elementId: check.id,
        severity: counts.violated > 0 ? 'warning' : 'info',
        result: resultOfCounts(counts),
        message: rollupMessage(rel, check.expression, rows[0]!.context, definition, counts, listed, rows),
        instances: { ...counts, listed },
        relation,
      });
    }
    // Whatever the group's size: a usage-owned relation's one other instance
    // (`part q1 : Q` over Q's `part p : P { constraint c2 … }`, whose own row is
    // the check itself) is a group of one, and its violation is still a finding.
    for (const [inst, same] of foldSharedCause(model, check, violated).slice(0, MAX_LISTED_VIOLATED)) out.push(violatedInstanceRow(model, check, relation, inst, same));
    // A group of one whose instance could not be read has no roll-up to count
    // it: it is a finding of its own, info, in the row's own sentence — as the
    // verify lane reports that row inconclusive.
    const only = rows.length === 1 ? rows[0]! : undefined;
    if (only !== undefined && only.result === 'unknown') {
      const unread = only.abstention === 'past-cap' || only.abstention === 'not-enumerated';
      const why = (only.detail ?? only.message).replace(/^Could not evaluate: /, '');
      // A row sentence that already says the relation is not read there (C.3) is said once.
      const head = `${relation} is not read in ${instanceLabel(only)}: `;
      out.push({
        elementId: anchorFor(model, check, only),
        severity: 'info',
        result: 'unknown',
        message: `${rel} (${check.expression}) ${unread ? 'is not read' : 'could not be read'} in ${quotePath(instanceLabel(only))}: ${why.startsWith(head) ? why.slice(head.length) : why}`,
        instance: instanceLabel(only),
        relation,
      });
    }
  }
  return out;
}

/**
 * The violated instances of a group, one entry per cause (PI-2): an instance
 * whose anchor is a line it shares with every instance of a definition
 * ({@link SpecialisationInstance.sharedAnchor}: r1 and r2 of `part def R { part
 * q : Q { attribute :>> L = 50.0; } }`) is the same finding as the first
 * violated instance anchored at that line, and is listed with it.
 */
function foldSharedCause(
  model: Model,
  check: ConstraintCheck,
  violated: readonly SpecialisationInstance[],
): Array<[SpecialisationInstance, SpecialisationInstance[]]> {
  const out: Array<[SpecialisationInstance, SpecialisationInstance[]]> = [];
  const byAnchor = new Map<ElementId, SpecialisationInstance[]>();
  for (const inst of violated) {
    const anchor = anchorFor(model, check, inst);
    const lead = inst.sharedAnchor === true ? byAnchor.get(anchor) : undefined;
    if (lead !== undefined) {
      lead.push(inst);
      continue;
    }
    const same: SpecialisationInstance[] = [];
    out.push([inst, same]);
    if (!byAnchor.has(anchor)) byAnchor.set(anchor, same);
  }
  return out;
}

/** One violated-instance finding, at the line that makes the instance differ; `same` are the instances that line breaks it in too. */
function violatedInstanceRow(model: Model, check: ConstraintCheck, relation: string, inst: SpecialisationInstance, same: readonly SpecialisationInstance[] = []): InstanceRollupRow {
  const also = same.length === 0 ? '' : `; the same line breaks it in ${same.slice(0, 5).map((i) => quotePath(instanceLabel(i))).join(', ')}${same.length > 5 ? `, \u2026 and ${num(same.length - 5)} more` : ''}`;
  return {
    elementId: anchorFor(model, check, inst),
    severity: 'warning',
    result: 'violated',
    message: violatedInstanceMessage(model, quotePath(relation), check.expression, inst) + also,
    instance: instanceLabel(inst),
    relation,
  };
}

/** The words of a folded finding for a verdict (and, for an unknown one, its cause): `contexts … miss the target`. */
export function foldVerdictWords(result: SpecialisationInstance['result'], cause: InstanceAbstention | undefined): string {
  if (result === 'violated') return 'miss the target';
  if (result === 'satisfied') return 'meet the target';
  return cause === undefined ? 'could not be read' : `could not be read, ${causeWords(cause)}`;
}

/** Context rows folded by (verdict, cause), in the order the first of each is met (PI-12). */
export function foldByVerdictAndCause<T extends { result: SpecialisationInstance['result']; cause?: InstanceAbstention }>(
  rows: readonly T[],
): Array<{ result: SpecialisationInstance['result']; cause: InstanceAbstention | undefined; rows: T[] }> {
  const groups = new Map<string, { result: SpecialisationInstance['result']; cause: InstanceAbstention | undefined; rows: T[] }>();
  for (const r of rows) {
    const cause = r.result === 'unknown' ? r.cause : undefined;
    const key = `${r.result}\u0000${cause ?? ''}`;
    const group = groups.get(key);
    if (group) group.rows.push(r);
    else groups.set(key, { result: r.result, cause, rows: [r] });
  }
  return [...groups.values()];
}

/** Binding-carried context rows past {@link TARGET_CONTEXT_FOLD}: one finding per verdict and cause, counting the rest (C.2). */
function foldViaRows(model: Model, check: ConstraintCheck, rows: readonly SpecialisationInstance[], relation: string): InstanceRollupRow[] {
  const order = sourceOrder(model);
  const out: InstanceRollupRow[] = [];
  for (const { result, cause, rows: list } of foldByVerdictAndCause(rows)) {
    const first = list.reduce((a, b) => ((order.get(a.featureId) ?? Infinity) <= (order.get(b.featureId) ?? Infinity) ? a : b));
    const more = list.length > 5 ? `, \u2026 and ${num(list.length - 5)} more` : '';
    out.push({
      elementId: anchorFor(model, check, first),
      severity: result === 'violated' ? 'warning' : 'info',
      result,
      message: `${quotePath(relation)} (${check.expression}): ${list.length} of ${rows.length} contexts a binding carries a value into ${foldVerdictWords(result, cause)} (${list.slice(0, 5).map((i) => quotePath(i.context)).join(', ')}${more})`,
      relation,
    });
  }
  return out;
}

/** The roll-up of a relation over more than {@link TARGET_CONTEXT_FOLD} usages: counts, the first five usages. */
function foldedRollupMessage(
  relation: string,
  expr: string,
  usages: readonly string[],
  counts: InstanceCounts,
  listed: string[],
  rows: readonly SpecialisationInstance[],
): string {
  const shown = usages.slice(0, 5).map(quotePath).join(', ');
  const more = usages.length > 5 ? `, \u2026 and ${num(usages.length - 5)} more` : '';
  const head = `${relation} (${expr}) read per instance in ${num(usages.length)} usages (${num(counts.total)} instances; first ${shown}${more})`;
  return `${head}: ${countsSentence(counts, listed, rows)}`;
}

/** The C.3 roll-up sentence: one finding counting a relation's instances. */
function rollupMessage(
  relation: string,
  expr: string,
  usage: string,
  definition: string,
  counts: InstanceCounts,
  listed: string[],
  rows: readonly SpecialisationInstance[],
): string {
  const head = `${relation} (${expr}) read in each of ${num(counts.total)} instances${usage ? ` of ${quotePath(usage)}` : ''}`;
  const tail = counts.generic > 0 ? ` \u2014 ${num(counts.generic)} of them generic (${quotePath(definition)}'s own)` : '';
  return `${head}: ${countsSentence(counts, listed, rows)}${tail}`;
}

/**
 * The C.3 violated-instance sentence, with the value-source clause: the value
 * the instance reads, the value it comes from, and the binding that carries it
 * (`load = 50 \u2014 q1.L = 50 through R17::Q's \`bind p.load = L\``).
 */
function violatedInstanceMessage(model: Model, relation: string, expr: string, inst: SpecialisationInstance): string {
  const read = inst.breaks !== undefined ? (inst.reads?.find((r) => r.path === inst.breaks) ?? inst.redefined) : inst.reads?.find((r) => r.via !== undefined);
  let detail = '';
  if (read && !read.via && inst.breaks !== undefined) {
    detail = `: ${read.path} = ${String(read.value)}${unitSuffix(read)}${read.text !== undefined ? ` (= ${read.text})` : ''}`;
  } else if (read?.via) {
    const v = read.via;
    const source = v.sourceValue !== undefined ? ` = ${String(v.sourceValue)}${v.sourceUnit !== undefined ? ` [${v.sourceUnit}]` : ''}` : '';
    detail = `: ${read.path} = ${String(read.value)}${unitSuffix(read)} \u2014 ${quoteSourcePath(v.sourcePath)}${source} through ${bindingText(model, v.bindingId)}`;
  }
  return `${relation} (${expr}) is violated in ${quotePath(instanceLabel(inst))}${detail}`;
}

/** `{holder}'s \`bind {l} = {r}\`` for a binding connector, or `a \`bind\`` where its ends cannot be spelled from its owner. */
function bindingText(model: Model, bindingId: ElementId): string {
  const b = model.get(bindingId);
  const owner = b?.ownerId != null ? b.ownerId : undefined;
  const l = b && owner !== undefined ? bindingEndPath(model, b.source?.[0], owner) : undefined;
  const r = b && owner !== undefined ? bindingEndPath(model, b.target?.[0], owner) : undefined;
  if (owner === undefined || l === undefined || r === undefined) return 'a `bind`';
  const holder = quotePath(effectiveQualifiedName(model, owner));
  // A quoted holder would end `''s`, which reads as an escaped quote.
  return holder.endsWith("'") ? `the \`bind ${l} = ${r}\` of ${holder}` : `${holder}'s \`bind ${l} = ${r}\``;
}

/**
 * One check per redefinition whose value conflicts with a BINDING it
 * overrides ({@link DefiningEquations.contradiction}), anchored at the
 * redefinition, in the sentence every surface refuses its value with: its
 * `id` is the redefinition's, its `expression` the binding as it holds there
 * (`load == 1.0`). `violated` where two literal values are decided to differ
 * — the validation surface reports it with every other violated check, and
 * the verification lane, which carries both values as axioms, finds them
 * inconsistent — and `unknown` where only an evaluation could compare them
 * (`:>> load = 50.0` over `load = 2.0 * k`): the two may meet, and the
 * verification lane decides.
 */
function contradictions(model: Model, pass: ScalarPass): ConstraintCheck[] {
  const out: ConstraintCheck[] = [];
  for (const f of model.userAll()) {
    if (f.attrs.value === undefined || f.attrs.value === null) continue;
    const conflict = pass.definitions.contradiction(f);
    const name = pass.definitions.nameOf(f);
    if (!conflict || name === undefined) continue;
    const { binding } = conflict;
    const unit = typeof binding.attrs.unit === 'string' && binding.attrs.unit !== '' ? ` [${binding.attrs.unit}]` : '';
    const sentence = contradictionSentence(model, f, conflict);
    out.push({
      id: f.id,
      ownerId: f.ownerId,
      expression: `${exprRef(name)} == ${String(binding.attrs.valueText ?? binding.attrs.value).trim()}${unit}`,
      result: conflict.decided ? 'violated' : 'unknown',
      message: conflict.decided ? `Constraint violated: ${sentence}` : `Could not evaluate: ${sentence}`,
      conflict: 'binding',
    });
  }
  // Two bindings a context inherits under one name (`part def C :> A, B`):
  // one check, at the most general context it arises in, anchored there.
  for (const { context, name, clash } of pass.definitions.contradictoryClashes()) {
    const v = clash.otherValue;
    const unit = typeof v.attrs.unit === 'string' && v.attrs.unit !== '' ? ` [${v.attrs.unit}]` : '';
    const sentence = clashSentence(model, context.id, clash);
    out.push({
      id: `${clash.other.id}@${context.id}`,
      ownerId: context.id,
      expression: `${exprRef(name)} == ${String(v.attrs.valueText ?? v.attrs.value).trim()}${unit}`,
      result: clash.decided ? 'violated' : 'unknown',
      message: clash.decided ? `Constraint violated: ${sentence}` : `Could not evaluate: ${sentence}`,
      conflict: 'clash',
    });
  }
  return out;
}

/**
 * The conflict of a binding that a package writes of a feature of another one (`bind P::top.L = x;` in Q), where the two ends state
 * values written with `=` that differ: each is one feature of the model, had by a usage of a package, and the way to it leads past no
 * reference. The binding is in no element that has both, so no row of its own reads it.
 */
function boundAcrossPackages(model: Model, b: ElementRecord): ConstraintCheck | undefined {
  if (b.ownerId === null || !isPackage(model.require(b.ownerId))) return undefined;
  const ends = [b.source?.[0], b.target?.[0]].map((id) => (id === undefined ? [] : usagesDownTo(model, id)));
  const isOne = ([top, ...below]: ElementRecord[]): boolean =>
    top?.ownerId != null && isPackage(model.require(top.ownerId)) && ![top, ...below].some((f) => f.attrs.isRef === true || f.attrs.isEnd === true || f.attrs.requirementRole !== undefined);
  const [left, right] = ends;
  if (!ends.every(isOne) || !bindsDifferingWrittenValues(model, left!.at(-1)!, right!.at(-1)!)) return undefined;
  const name = ([top, ...below]: ElementRecord[]): string =>
    [top!.ownerId === b.ownerId ? effectiveNameOf(model, top!) ?? '' : effectiveQualifiedName(model, top!.id), ...below.map((f) => effectiveNameOf(model, f) ?? '')].join('.');
  const [l, r] = [name(left!), name(right!)];
  return {
    id: b.id,
    ownerId: b.ownerId,
    expression: `${l} == ${r}`,
    result: 'violated',
    message:
      `Constraint violated: ${effectiveQualifiedName(model, b.ownerId)} binds ${l} to ${r} (\`bind ${l} = ${r}\`), and the model states different values for the ` +
      'two — a binding holds as a value written with `=` does, so the model states both values',
    conflict: 'bind',
  };
}

/**
 * One check per binding connector whose two ends, read in a context the
 * binding holds in — where it is written, and every context that specialises
 * its owner and reads an end differently ({@link
 * DefiningEquations.changingContexts}), as a definition's assert is read
 * there — are values the model states that are decided to DIFFER: `bind
 * p.load = L` in Q over P's `load = 1.0`, read in `q : Q { attribute :>> L =
 * 50.0; }`. A binding holds in every instance, and a value written with `=` is
 * a binding too (strict KerML), so the model states both values: `violated`,
 * anchored at the connector (`<its id>@<the context's id>` in a context), in
 * the expression the binding is there (`p.load == L`). Read nowhere but by
 * the verification lane, which found the axioms inconsistent, the binding was
 * dropped silently on this surface and the numeric one, and the model
 * feasible. Judged by the one pipeline ({@link judgeConstraint}); an end with
 * no value there — a valueless feature, or a `default` the binding overrides
 * ({@link defaultGivesWay}) — leaves nothing to contradict, and no check.
 * Two defaults bound to each other read no value unless they are one
 * constant (`heldDefaults`), so they never differ here, and no pair is skipped
 * for being written `default`: an end with a default and an asserted
 * equation that defines it reads the equation's value, one the model states
 * (`L default = 5.0` with `assert constraint { L == 5.0 }`, bound to a `load`
 * P asserts is 7.0, is a contradiction). A conflict read at an end a value
 * this tool does not read may reach ({@link equatedPartsRefusal}: an unread
 * binding, or an asserted equation it does not read) is `unknown`, in that
 * sentence — unless two values written with `=` differ as written. A reading
 * that throws is that row's, `unknown` in the A.9 `internal` sentence
 * (A.2.9), never a throw out of the sweep.
 */
function bindingConflicts(model: Model, pass: ScalarPass): ConstraintCheck[] {
  const out: ConstraintCheck[] = [];
  for (const b of model.userAll()) {
    if (b.ownerId == null || !isBindingConnector(b)) continue;
    // One end a feature of an instance ENCLOSING the usage the binding is
    // written in (R's `L` in `part q : Q { bind p.load = L; }`): the binding is
    // read in the element around it that holds both ends — R, at `q.p.load ==
    // L` — and in every context that changes them there ({@link
    // bindingHolder}). Skipped, r2's q's p's own `load = 3.0` against r2's L of
    // 50 (EB4) was a contradiction no row reported.
    const read = bindingHolder(model, b);
    const owner = read?.holder;
    const left = read?.left;
    const right = read?.right;
    if (!owner || left === undefined || right === undefined || left === right) {
      const apart = boundAcrossPackages(model, b);
      if (apart !== undefined) out.push(apart);
      continue;
    }
    const expr = `${exprRef(left)} == ${exprRef(right)}`;
    const at: ElementRecord = owner.id === b.ownerId ? b : { ...b, ownerId: owner.id };
    // A throw in the binding's own context walk (A.2.9): which other contexts read it is unknown, so one row says
    // so, `unknown`, and the binding's row where it is written stands.
    let others: ElementRecord[] = [];
    try {
      others = pass.definitions.changingContexts(at, [left, right]);
    } catch (e) {
      const sentence = failedReadingSentence(`\`bind ${left} = ${right}\``, `the contexts that read it beside ${pass.definitions.contextName(owner.id)}`, e);
      out.push({
        id: `${b.id}@contexts`,
        ownerId: owner.id,
        expression: expr,
        result: 'unknown',
        message: `Could not evaluate: ${sentence}`,
        conflict: 'bind',
      });
    }
    for (const x of [owner, ...others]) {
      // A context listed only because a member reads its own value there: its
      // relations are read at its instance (E7), but the binding's own row is
      // not filed there yet — sound, only weaker.
      if (x.id !== owner.id && pass.definitions.readsBoundOnly(at, [left, right], x.id)) continue;
      const reading: ElementRecord = {
        ...b,
        eClass: 'ConstraintUsage',
        ownerId: x.id,
        attrs: { ...b.attrs, expression: expr },
      };
      const where = pass.definitions.contextName(x.id);
      let result: ConstraintCheck['result'];
      let unread: string | undefined;
      try {
        // Two ends whose values are written with `=` and differ as written
        // (A.5) read nothing, so the pair is this binding's to report — only
        // its own pair: another binding of the component reports its own.
        const ends = [left, right].map((end) => ({ den: pass.definitions.denote(x.id).get(end), name: end.slice(end.lastIndexOf('.') + 1) }));
        const [l, r] = ends.map((e) => e.den?.feature);
        const against = l !== undefined && r !== undefined && bindsDifferingWrittenValues(model, l, r);
        // So is an end its element's asserted equation defines, against a
        // value written with `=` the equation does not give it there
        // (`definedAgainstBoundIn`): the same contradiction, decided where the
        // binding's valued members are read — what every reading of that end
        // abstains on.
        const defined = ends.map((e) => (e.den !== undefined ? definedAgainstBoundAt(model, e.den.feature, e.den.instance, e.name) : undefined));
        const contradicted = against || defined.some((v) => v?.verdict === 'differs');
        // A pair only an evaluation could compare reads nothing either where
        // that does not decide it (A.5): the pair is judged at its two values as
        // written, in a pass that reads only this binding's two ends where each
        // is stated — a value read through another pair A.5 abstains on is no
        // value it judges (SC: `bind K = M` beside `bind load = L`).
        const undecided =
          !contradicted &&
          ((l !== undefined && r !== undefined && bindsUndecidedWrittenValues(model, l, r)) || defined.some((v) => v?.verdict === 'undecided'));
        const judging = undecided
          ? statedPass(model, new Set(ends.flatMap((e) => (e.den !== undefined ? [`${e.den.instance}::${e.name}`] : []))))
          : pass;
        result = contradicted ? 'violated' : judgeConstraint(model, reading, expr, judging).result;
        // Read in a context that declares an end's name anew without `:>>` beside the one the holder names (g8): the
        // pair is no pair of the model's there, in its own sentence.
        if (result !== 'unknown' && x.id !== owner.id) unread = hiddenReadSentence(model, `bind ${left} = ${right}`, owner.id, x.id, [left, right]);
        // An end a value this tool does not read may reach (equatedPartsRefusal):
        // the conflict read there is no conflict of the model's. PA's `bind p2.M
        // = K` beside P's `L == M`: p2's M is K's 9, which the equation makes
        // p2's L too, where M was read from L's default 2 and the pair reported.
        if (!against && result === 'violated') unread ??= equatedPartsRefusal(model, b.id, expr, x.id === b.ownerId ? undefined : { contextId: x.id });
        // So is a pair read at an end two asserted equations give two values (contradictedDefinitionRefusal), decided
        // or not: the first equation written gave the end its value, so the pair was reported in one order only.
        if (!against) unread ??= contradictedDefinitionRefusal(model, b.id, expr, x.id === b.ownerId ? undefined : { contextId: x.id });
      } catch (e) {
        // A.2.9: a reading that throws is this row's, reported — never a throw
        // out of the sweep, which emptied the Problems view.
        const sentence = failedReadingSentence(`\`bind ${left} = ${right}\``, where, e);
        out.push({
          id: x.id === owner.id ? b.id : `${b.id}@${x.id}`,
          ownerId: x.id,
          expression: expr,
          result: 'unknown',
          message: `Could not evaluate: ${sentence}`,
          conflict: 'bind',
        });
        continue;
      }
      if (unread !== undefined) {
        out.push({
          id: x.id === owner.id ? b.id : `${b.id}@${x.id}`,
          ownerId: x.id,
          expression: expr,
          result: 'unknown',
          message: `Could not evaluate: ${unread}`,
          conflict: 'bind',
        });
        continue;
      }
      if (result !== 'violated') continue;
      const holder = effectiveQualifiedName(model, owner.id);
      // One read in an element around the one it is written in (EB4's `bind
      // p.load = L` in R's q, read in R as `q.p.load == L`) is quoted as
      // written, where it is written: the line an author searches for.
      const written =
        owner.id === b.ownerId
          ? undefined
          : `\`bind ${[b.source?.[0], b.target?.[0]]
              .map((id) => bindingEndPath(model, id, b.ownerId!) ?? (id !== undefined ? effectiveNameOf(model, model.get(id) ?? b) : undefined) ?? '…')
              .join(' = ')}\` in ${effectiveQualifiedName(model, b.ownerId)}`;
      const sentence =
        written !== undefined
          ? `${written}, read ${x.id === owner.id ? 'in' : `in ${where} through`} ${holder} as \`${left} == ${right}\`, binds ${left} to ` +
            `${right}, and the model states different values for the two there — a binding holds in every instance, as a ` +
            'value written with `=` does, so the model states both values'
          : `${x.id === owner.id ? holder : `${holder}'s binding, read in ${where},`} binds ${left} to ${right} ` +
            `(\`bind ${left} = ${right}\`), and the model states different values for the two there — a binding ` +
            'holds in every instance, as a value written with `=` does, so the model states both values';
      out.push({
        id: x.id === owner.id ? b.id : `${b.id}@${x.id}`,
        ownerId: x.id,
        expression: expr,
        result: 'violated',
        message: `Constraint violated: ${sentence}`,
        conflict: 'bind',
      });
    }
  }
  // A package's binding on a definition's feature, against an instance's own value that differs from the one the binding
  // joins it to: the binding is read where it is written, so none of the above names the pair (W4o's p4).
  for (const c of headBindingConflicts(model)) {
    out.push({
      id: `${c.binding.id}@${c.instance.id}`,
      ownerId: c.instance.id,
      expression: `${c.left} == ${c.right}`,
      result: 'violated',
      message: `Constraint violated: ${headBindingSentence(model, c)}`,
      conflict: 'bind',
    });
  }
  return out;
}


/**
 * The instance symbol of a feature the asserted equation `assertion` says the value of, where that feature has a value
 * written with `=` as the context `context` reads it; `undefined` where it has none.
 */
function writtenAt(model: Model, assertion: ElementRecord, context: ElementId, pass: ScalarPass): string | undefined {
  for (const name of namesDefinedBy(model, assertion)) {
    const den = pass.definitions.denote(context).get(name);
    const source = den === undefined ? undefined : valueSourceOf(model, den.feature);
    if (source !== undefined && source.attrs.defaultValue !== true) return `${den!.instance}::${name.slice(name.lastIndexOf('.') + 1)}`;
  }
  return undefined;
}

/**
 * Why a relation of `ownerId` that abstains in the context `contextId` is not
 * read there, where a name it reads is a feature a binding joins that the
 * context redefines under a name of its own (R38's `q2 : Q { attribute ld :>>
 * load; }` for Q's `c { load <= 5.0 }` over Q's `bind load = L`): this tool
 * does not read what the binding gives the renamed feature — with that
 * renamed feature, where the row's finding points — or `undefined`.
 * The row said "a referenced value is unknown", which named nothing an
 * author could act on.
 */
function renamedIn(
  model: Model,
  pass: ScalarPass,
  ownerId: ElementId,
  contextId: ElementId,
  names: readonly string[],
): { sentence: string; member: ElementRecord } | undefined {
  const there = pass.definitions.denote(contextId);
  const here = pass.definitions.denote(ownerId);
  for (const n of names) {
    const head = n.split('.')[0]!;
    const f = here.get(head)?.feature;
    const g = there.get(head)?.feature;
    if (!f || !g || g.id === f.id || effectiveNameOf(model, g) === head) continue;
    if (!redefinedClosure(model, g).some((r) => r.id === f.id) || ![...joinedTo(model, f.id)].some((id) => id !== f.id)) continue;
    const name = effectiveNameOf(model, g) ?? `«${g.eClass}»`;
    const sentence =
      `${pass.definitions.contextName(contextId)} redefines the bound \`${head}\` under a name of its own (\`${name} :>> ${head}\`), ` +
      `and this tool does not read what a binding gives a feature so renamed, so ${effectiveQualifiedName(model, ownerId)}'s ` +
      `\`${n}\` is not read there`;
    return { sentence, member: g };
  }
  return undefined;
}

/**
 * The clause a row an asserted relation is read again in, through a usage that subsets a feature the instance reads
 * otherwise, says so with ({@link subsettingRereadsOf}).
 */
function rereadClause(model: Model, reread: SubsettingReread): string {
  const who = effectiveQualifiedName(model, reread.context.id);
  return reread.via
    .map(({ usage, subsetted }) => {
      const u = effectiveNameOf(model, usage) ?? `«${usage.eClass}»`;
      const g = effectiveNameOf(model, subsetted) ?? `«${subsetted.eClass}»`;
      return `\`${u}\` subsets \`${g}\`, so every \`${u}\` of ${who} is one of its \`${g}\`s, and is read as one`;
    })
    .join('; ');
}

/**
 * Read a definition's constraint in every context that specialises the
 * definition and reads it differently ({@link DefiningEquations.changingContexts}):
 * one {@link SpecialisationInstance} per context, judged by the one pipeline
 * with the constraint's owner's names replaced by the context's. SysML makes a
 * constraint of P a feature of every P, so P's own verdict at P's values says
 * nothing of `part p : P { attribute :>> load = 50.0; }` over a `default`, and
 * `light : D { :>> k = 0.1 }` read `lim = 10.0 * k` as D's 20. A clause of a
 * requirement is read so in every context that binds its subject — `satisfy R
 * by p`, `requirement r : R { subject s = p; }` — at p's values, not at those
 * of the subject's type. With `clause`, `el` is one of a requirement in another,
 * read by the names of that one, and in that one itself where that reads it
 * otherwise ({@link DefiningEquations.readsAround}).
 */
function readInContexts(
  model: Model,
  el: ElementRecord,
  expr: string,
  check: ConstraintCheck,
  pass: ScalarPass,
  groups?: readonly InstanceGroup[],
  clause?: ReadClause,
): void {
  if (el.ownerId == null) return;
  const allNames = namesIn(expr);
  const walked = readingContextsOf(model, pass.definitions, el, allNames);
  // A throw in the relation's own context walk (A.2.9): which other contexts read it is unknown, so one row says
  // so, `internal`, and the relation's own row stands. (The obligations lane files the same refusal.)
  if ('failed' in walked) {
    const sentence = walked.failed;
    const ownerId = el.ownerId;
    (check.instances ??= []).push({
      contextId: ownerId,
      context: effectiveNameOf(model, model.get(ownerId)!) ?? pass.definitions.contextName(ownerId),
      featureId: ownerId,
      qualifiedName: effectiveQualifiedName(model, ownerId),
      bindings: [],
      result: 'unknown',
      message: `Could not evaluate: ${sentence}`,
      detail: `Could not evaluate: ${sentence}`,
      abstention: 'internal',
      cause: 'internal',
    });
    return;
  }
  // An asserted relation read through a usage that subsets a feature an instance reads otherwise is read again in
  // each such instance, the usage read as one of what that feature is there ({@link subsettingRereadsOf}).
  const rereads = subsettingRereadsOf(model, el.id);
  const contexts = [...walked.contexts, ...[...rereads.values()].map((r) => r.context).filter((c) => !walked.contexts.some((x) => x.id === c.id))];
  if (clause !== undefined && pass.definitions.readsAround(clause)) contexts.unshift(model.require(el.ownerId));
  if (contexts.length === 0) return;
  const owner = el.ownerId;
  const ownIds = pass.definitions.scope(owner, 'all');
  const ownValues = idsIn(pass, owner);
  const target = targetName(model, el, clause?.said.through);
  const instances = check.instances ?? [];
  const groupFor = new Map((groups ?? []).map((g) => [g.usageId, g] as const));
  let broken = 0;
  // The elements an expanded group's row reads as their own instance (q2's
  // `part :>> p { … }` is q2's p): that row is the relation read there.
  const standing = new Set((groups ?? []).filter((g) => g.expanded).flatMap((g) => [...(g.standsFor?.values() ?? [])]));
  for (const x of contexts) {
    // A shared usage U (F7) whose group {@link instanceGroups} expanded: read
    // per instance — the generic (U's own) row and one per other instance. An
    // unexpanded group keeps today's refusal, in its sentence.
    const group = groupFor.get(x.id);
    if (group === undefined && standing.has(x.id)) continue;
    if (group !== undefined) {
      if (group.expanded) {
        instances.push(...groupInstanceRows(model, el, expr, pass, group));
      } else {
        instances.push({
          contextId: x.id,
          context: effectiveNameOf(model, x) ?? pass.definitions.contextName(x.id),
          featureId: x.id,
          qualifiedName: effectiveQualifiedName(model, x.id),
          bindings: [],
          result: 'unknown',
          message: `Could not evaluate: ${group.refusal!.sentence}`,
          detail: `Could not evaluate: ${group.refusal!.sentence}`,
          abstention: group.refusal!.kind,
          cause: group.refusal!.kind,
          ...(group.refusal!.unread ? { unread: group.refusal!.unread } : {}),
        });
      }
      continue;
    }
    const reread = rereads.get(x.id);
    // A general's body as the context spells it: Q's `p.x` is q's `pp.x` over `part pp :>> p` ({@link respelledIn}).
    const text = reread?.expression ?? respelledIn(model, pass.definitions, x.id, owner, expr);
    const reading: ElementRecord =
      reread || text !== expr ? { ...el, ownerId: x.id, attrs: { ...el.attrs, expression: text } } : { ...el, ownerId: x.id };
    const names = reread ? namesIn(text) : allNames;
    const bodyNames = relationNamesOf(text);
    // A context whose reading met a binding above it (F5), or one listed only
    // because a member reads its own value there (M7's `Q::c in q2`, E7), is
    // read per instance — at the context's own instance — instead of being
    // refused. Past a cap, or over a member the model states twice there
    // (`boundStatedTwiceIn`), the refusal is kept in its sentence.
    const above = pass.definitions.boundAbove(x.id, bodyNames);
    const cap = above !== undefined && 'pastCap' in above;
    const via = !cap && above !== undefined;
    // Every reading a binding carries is an instance's reading (`via`, PI-3),
    // decided or refused: that one, and one whose values reach what the
    // relation reads through a binding of its owner — h2c's and k2's `Q::c in
    // q` (q's L, Q's `bind p.load = L`), M7's `Q::c in q2` (q2's K, through the
    // bound L). It is `constraint-by-instance`'s, at the instance's own line.
    // So is one that renames the bound end the relation reads (R38's `ld :>>
    // load`), whose row the binding's value is unread in ({@link renamedIn}):
    // routed as a target's, mbse-workflow reported it and never blocked on it.
    const renamed = renamedIn(model, pass, owner, x.id, bodyNames);
    const carried =
      above !== undefined ||
      renamed !== undefined ||
      pass.definitions.readsThroughBinding(el, names, x.id) ||
      pass.definitions.valuedByBinding(x.id, owner, names);
    const readAs = carried ? pass.definitions.instanceNameOf(x.id) : undefined;
    const here =
      !cap && !via && pass.definitions.readsBoundOnly(el, names, x.id)
        ? pass.definitions.boundStatedTwiceIn(el, names, x.id)
        : undefined;
    // A name x declares anew without `:>>` beside the one the relation's owner names (G8A's `K == L`, P's plain
    // `K == 70.0` read in P2): not read there, in its own sentence (G-pair-b).
    const hidden = hiddenReadSentence(model, expr.trim(), owner, x.id, bodyNames);
    const why =
      hidden !== undefined
        ? hidden
        : cap
          ? boundAboveSentence(pass.definitions, x.id, above!)
          : here !== undefined
            ? boundHereSentence(pass.definitions, x.id, here)
            : undefined;
    let judged: Judgement = why !== undefined
      ? { result: 'unknown', message: `Could not evaluate: ${why}`, gap: false, ...(cap ? { abstention: 'past-cap' as const } : {}) }
      : judgeConstraint(model, reading, text, pass);
    // An asserted equation is checked against the value the context writes, whatever else a binding joins that value to: Q5's
    // `L = 7.0` breaks Q's `L == 50.0`, though beside `bind p.load = L` over a load of 1 no reading of L is given.
    const written = why === undefined && judged.result === 'unknown' && isAsserted(el) ? writtenAt(model, el, x.id, pass) : undefined;
    let using = pass;
    if (written !== undefined) {
      const asWritten = statedPass(model, new Set([written]));
      const strict = judgeConstraint(model, reading, text, asWritten);
      if (strict.result !== 'unknown') [judged, using] = [strict, asWritten];
    }
    // Unread where the context renames a bound feature the relation reads: said so.
    if (judged.result === 'unknown' && why === undefined && judged.abstention === undefined && renamed !== undefined) {
      judged = { ...judged, message: `Could not evaluate: ${renamed.sentence}` };
    }
    const ids = pass.definitions.scope(x.id, 'all');
    const scope = combinedScope(model, reading, using);
    // What the context reads differently: the measures with no value where the
    // constraint is written, else every name it reads through another feature
    // — or reads IN the context, as the context's own value (`readAt`).
    const own = (n: string): boolean => pass.definitions.readAt(x.id, n) !== undefined;
    const changed = names.filter((n) => ids.get(n) !== undefined && (ids.get(n) !== ownIds.get(n) || own(n)));
    const missing = changed.filter((n) => !ownValues.has(n));
    // A value read in the context is shown beside a missing measure: it is why
    // the context reads the body otherwise.
    const read = missing.length > 0 ? [...missing, ...changed.filter((n) => own(n) && !missing.includes(n))] : changed;
    const satisfied = pass.definitions.satisfaction(x.id);
    const shown: SpecialisationBinding[] = read.map((n) => {
      const featureId = ids.get(n)!;
      const value = scope(n);
      // A name the context reads through a chain reaches a feature that is not the context's `n`: the
      // finding names the context's instance (a satisfy's satisfier), not that feature.
      const through = !own(n) && n.includes('.') && effectiveQualifiedName(model, featureId) !== `${effectiveQualifiedName(model, x.id)}::${n.split('.').join('::')}`;
      return {
        name: n,
        featureId,
        // A reread names the context too: the feature it reads is not the context's own `p1` (`w::p1.load`).
        ...(through || reread !== undefined || (own(n) && placeAskedAt(x) !== undefined) ? { instance: placeAskedAt(x) ?? instancePathOf(model, satisfied?.satisfier ?? x) } : {}),
        // A value read in the context is the context's own: named by it.
        qualifiedName: own(n)
          ? `${pass.definitions.contextName(x.id)}::${n}`
          : effectiveQualifiedName(model, featureId),
        ...(typeof value === 'number'
          ? { value: Number(value.toPrecision(6)) }
          : typeof value === 'boolean' || typeof value === 'string'
            ? { value }
            : {}),
      };
    });
    const contextName = placeAskedAt(x) ?? effectiveNameOf(model, satisfied?.satisfier ?? x) ?? nameOf(satisfied?.satisfier ?? x);
    // The read whose value breaks the relation, where it read several (PI-2); or, where the context is an
    // element of its own instance (`instanceAnchor`'s `mine`), a value it redefines that no read lists (194).
    const ownsFrame =
      readAs !== undefined &&
      x.attrs.isLibrary !== true &&
      x.attrs.implicit !== true &&
      (isUsage(x.eClass) || (isDefinition(x.eClass) && x.eClass !== 'Package' && x.eClass !== 'LibraryPackage')) &&
      pass.definitions.instanceNameOf(x.id) === readAs;
    const broke =
      readAs !== undefined && judged.result === 'violated' && broken++ < TARGET_CONTEXT_FOLD
        ? breakingRead(model, el, reading, text, pass, undefined, judged, ownsFrame)
        : undefined;
    const several = broke !== undefined && (broke.redefined === true || (judged.reads?.length ?? 0) > 1);
    // The renamed end, for a row it leaves unread: the line an author edits.
    const anchor =
      readAs === undefined
        ? judged.result === 'violated' ? sharedFeatureAnchor(model, x, shown[0]?.featureId) : undefined
        : renamed !== undefined && judged.result === 'unknown'
          ? renamed.member.id
          : instanceAnchor(model, pass.definitions, readAs, several ? [broke.path] : names, several ? [broke] : judged.reads, undefined, x.id, broke !== undefined)?.id;
    // A violated `assert` says why a `default` stood at this instance, read as the instance reads its names (the
    // context is the owner): q's `:>> L = 50.0` is no default, and P's `load default = 1.0` is the one that stood.
    const kept = judged.result === 'violated' ? standingFor(model, reading) : undefined;
    const plainSaid = instanceMessage(model, judged, shown, contextName, target, expr, scope);
    const said = reread ? `${plainSaid} — ${rereadClause(model, reread)}` : plainSaid;
    instances.push({
      contextId: x.id,
      context: contextName,
      featureId: shown[0]?.featureId ?? x.id,
      qualifiedName: effectiveQualifiedName(model, shown[0]?.featureId ?? x.id),
      ...(shown[0]?.value !== undefined ? { value: shown[0].value } : {}),
      bindings: shown,
      result: judged.result,
      message: kept !== undefined ? `${said} — ${kept}` : said,
      detail: judged.message,
      ...(clause !== undefined ? { through: clause.said.through.map((q) => q.id), expression: text } : {}),
      ...(kept !== undefined ? { standing: kept } : {}),
      ...(readAs !== undefined ? { via: true as const, readAs } : {}),
      ...(anchor !== undefined ? { anchorId: anchor } : {}),
      ...(judged.abstention !== undefined ? { abstention: judged.abstention } : {}),
      ...(causeOf(judged) !== undefined ? { cause: causeOf(judged) } : {}),
      ...(judged.reads ? { reads: judged.reads } : {}),
      ...(broke !== undefined ? { breaks: broke.path } : {}),
      ...(broke?.redefined === true ? { redefined: broke } : {}),
      ...(judged.sides ? { sides: judged.sides } : {}),
    });
  }
  if (instances.length > 0) check.instances = instances;
}

/**
 * The rows of one expanded group (F7, A.7): a relation read in the shared
 * usage `group.usageId` once per instance — the generic row (the usage's own
 * instance, `{Rel} in {U} ({D}'s own)`), then one row per other instance
 * (`{Rel} in {I}`). Each is judged by the one pipeline at that instance, so a
 * binding that gives one instance its own value reads that value there. An
 * instance whose own element reads the relation otherwise than the usage
 * (`group.readIn`: q2's `part :>> p { attribute :>> extra = 20.0; }`, Q2's
 * `part :>> p : P2`) is judged in that element, at the instance; one the
 * coverage guard lists (`group.otherwise`) is not judged: its row abstains in
 * the guard's sentence.
 *
 * Instances read alike are judged once ({@link readAlike}): tree10's 3,070
 * instances read L from eleven components, and each of the 512 under `top`
 * reads top's. A decided reading is kept with the questions it asked of its
 * instance's spelling ({@link InstanceLookup}); another instance whose
 * questions get the same answers ({@link lookupsHold}) takes the same path, so
 * its row is that reading — the verdict, the values and their sources — with
 * the symbols that extend the instance spelled for its own.
 *
 * A row whose reading throws is that row's `internal` abstention (A.2.9), in
 * the sentence naming the error ({@link failedReadingSentence}): the expansion never
 * throws, so the group's other rows, the sweep's other relations and every
 * other rule's findings stand.
 */
function groupInstanceRows(
  model: Model,
  el: ElementRecord,
  expr: string,
  pass: ScalarPass,
  group: InstanceGroup,
  withGeneric = true,
): SpecialisationInstance[] {
  const definitions = pass.definitions;
  const usage = model.get(group.usageId);
  if (!usage) return [];
  const reading: ElementRecord = { ...el, ownerId: usage.id };
  const ids = definitions.scope(usage.id, 'all');
  const names = namesIn(expr);
  const shown: SpecialisationBinding[] = names.map((n) => {
    const featureId = ids.get(n);
    return {
      name: n,
      featureId: featureId ?? el.id,
      qualifiedName: featureId !== undefined ? effectiveQualifiedName(model, featureId) : `${definitions.contextName(usage.id)}::${n}`,
    };
  });
  const contextName = definitions.contextName(usage.id);
  const featureId = shown[0]?.featureId ?? usage.id;
  const qualifiedName = effectiveQualifiedName(model, featureId);
  const rows: SpecialisationInstance[] = [];
  const broken = new Map<string, InstanceRead | undefined>();
  const breaking = (inst: string, judged: Judgement, readIn: ElementId | undefined): InstanceRead | undefined => {
    const key = breakKey(judged, readIn);
    if (broken.has(key)) return broken.get(key);
    if (broken.size >= MAX_LISTED_VIOLATED) return undefined;
    const found = breakingRead(model, el, readIn !== undefined ? { ...el, ownerId: readIn } : reading, expr, pass, inst, judged, readIn !== undefined);
    broken.set(key, found);
    return found;
  };
  // One row per instance, thousands to a group: its fields set in the order they print.
  const push = (inst: string | undefined, judged: Judgement, readIn?: ElementId): void => {
    const row: SpecialisationInstance = {
      contextId: readIn ?? usage.id,
      context: contextName,
      featureId,
      qualifiedName,
      bindings: shown,
      result: judged.result,
      message: judged.message,
      detail: judged.message,
    };
    if (inst === undefined) row.generic = true;
    else row.instance = inst;
    const element = inst !== undefined ? group.standsFor?.get(inst) : undefined;
    if (element !== undefined) row.elementId = element;
    // Where the instance's finding points (PI-2): its own line, not the shared usage — that of the read
    // whose value breaks the relation where it read several. Instances that read alike share one answer
    // ({@link breakKey}); only the first {@link MAX_LISTED_VIOLATED} distinct readings of the group are asked.
    const broke = inst !== undefined && judged.result === 'violated' ? breaking(inst, judged, readIn) : undefined;
    if (broke !== undefined) row.breaks = broke.path;
    if (broke?.redefined === true) row.redefined = broke;
    const several = broke !== undefined && (broke.redefined === true || (judged.reads?.length ?? 0) > 1);
    const anchor =
      inst !== undefined
        ? instanceAnchor(model, definitions, inst, several ? [broke.path] : names, several ? [broke] : judged.reads, readIn, readIn ?? element, broke !== undefined)
        : undefined;
    if (anchor !== undefined) {
      row.anchorId = anchor.id;
      if (anchor.shared) row.sharedAnchor = true;
    }
    if (judged.abstention !== undefined) row.abstention = judged.abstention;
    const cause = causeOf(judged);
    if (cause !== undefined) row.cause = cause;
    if (judged.reads) row.reads = judged.reads;
    if (judged.sides) row.sides = judged.sides;
    rows.push(row);
  };
  // One row's judgement, contained (A.2.9): a throw is that row's abstention.
  const judged = (inst: string | undefined, judge: () => Judgement): Judgement => {
    try {
      return judge();
    } catch (e) {
      const sentence = failedReadingSentence(effectiveQualifiedName(model, el.id), inst ?? definitions.instanceNameOf(usage.id), e);
      return { result: 'unknown', message: `Could not evaluate: ${sentence}`, gap: false, abstention: 'internal', abstentionSentence: sentence };
    }
  };
  if (withGeneric) push(undefined, judged(undefined, () => judgeConstraint(model, reading, expr, pass)));
  // The shared reading, set up at its first use — inside that row's containment.
  let alike: ((inst: string) => Judgement) | undefined;
  const readShared = (inst: string): Judgement => (alike ??= readAlike(model, reading, expr, names, pass))(inst);
  for (const inst of group.instances.slice(1)) {
    const otherwise = group.otherwise?.get(inst);
    const readIn = group.readIn?.get(inst);
    if (otherwise !== undefined) {
      push(inst, {
        result: 'unknown',
        message: `Could not evaluate: ${otherwise.sentence}`,
        gap: false,
        abstention: otherwise.kind,
        abstentionSentence: otherwise.sentence,
      });
    } else if (readIn !== undefined) {
      push(inst, judged(inst, () => judgeConstraint(model, { ...el, ownerId: readIn }, expr, pass, undefined, inst)), readIn);
    } else if (!shareReadings) {
      push(inst, judged(inst, () => judgeConstraint(model, reading, expr, pass, undefined, inst)));
    } else {
      push(inst, judged(inst, () => readShared(inst)));
    }
  }
  return rows;
}

/**
 * Off only while {@link withEveryInstanceJudged} runs: then no instance of a
 * group takes its row from another read alike ({@link readAlike}).
 */
let shareReadings = true;

/**
 * Run `run` with every instance of every group judged by the whole pipeline,
 * none taking its row from another instance read alike ({@link readAlike}) —
 * the reading the shared rows are held to, row for row.
 */
export function withEveryInstanceJudged<T>(run: () => T): T {
  const before = shareReadings;
  shareReadings = false;
  try {
    return run();
  } finally {
    shareReadings = before;
  }
}

/** How many decided readings {@link readAlike} keeps to try, the latest used first. */
const MAX_READ_ALIKE = 8;

/** A decided reading {@link readAlike} keeps, with what it asked of its instance's spelling. */
interface ReadAlike {
  inst: string;
  result: 'satisfied' | 'violated';
  lookups: InstanceLookup[];
  /** The reads, each with the part of its symbol after the instance where the symbol extends it. */
  reads?: Array<{ read: InstanceRead; suffix?: string }>;
}

/**
 * The judge of a group's instances that shares one reading among instances
 * read alike ({@link groupInstanceRows}): each instance is judged by the whole
 * pipeline ({@link judgeConstraint}) unless a decided reading of another one
 * kept here asked questions of its spelling that get the same answers for
 * this one ({@link lookupsHold}). Then the row is that reading's verdict and
 * reads, its symbols that extend the other instance spelled for this one, and
 * its message said again over them — the only places the instance's spelling
 * enters a decided row (`Constraint satisfied (load = 50 in {I}, …)`).
 *
 * A reading is kept only where the spelling enters nothing else. Not kept: a
 * reading whose message is more than the verdict over its reads (an equation
 * that defines, a tie, an abstention), and one whose read symbol or value
 * source spells the instance other than by extending it. A read is left out
 * where its symbol is the qualified name of the feature it denotes ({@link
 * DefiningEquations.instanceReadings}); an instance that one of those names
 * spells is neither kept nor shared, so no read is left out for one instance
 * and kept for another.
 */
function readAlike(
  model: Model,
  reading: ElementRecord,
  expr: string,
  names: readonly string[],
  pass: ScalarPass,
): (inst: string) => Judgement {
  const definitions = pass.definitions;
  const usage = reading.ownerId!;
  const denoted = definitions.denote(usage);
  const qualified: string[] = [];
  for (const root of [usage, reading.id]) {
    for (const n of names) {
      const d = definitions.denote(root).get(n);
      if (d) qualified.push(definitions.qualifiedNameOf(definitions.carrier(d.reader, d.feature).id));
    }
  }
  const spells = spellsInstance;
  const unspelled = (inst: string): boolean => !qualified.some((q) => spells(q, inst));
  const kept: ReadAlike[] = [];
  const message = (result: 'satisfied' | 'violated', reads: InstanceRead[] | undefined): string =>
    result === 'satisfied' ? `Constraint satisfied${readsClause(model, reads)}` : `Constraint violated: ${expr}${readsClause(model, reads)}`;
  const keep = (inst: string, judged: Judgement, lookups: readonly InstanceLookup[]): ReadAlike | undefined => {
    if (judged.result === 'unknown' || judged.tie || judged.abstention !== undefined || judged.cause !== undefined) return undefined;
    if (judged.message !== message(judged.result, judged.reads)) return undefined;
    const reads: Array<{ read: InstanceRead; suffix?: string }> = [];
    for (const read of judged.reads ?? []) {
      if (read.via !== undefined && spells(read.via.sourceSymbol, inst)) return undefined;
      const d = denoted.get(read.path);
      const own = d ? definitions.symbolOf(d) : undefined;
      // A value source is the same object in every row that shares the reading: frozen.
      if (read.via !== undefined) Object.freeze(read.via);
      if (spells(read.symbol, inst)) {
        if (read.symbol === own) return undefined;
        reads.push({ read, suffix: read.symbol.slice(inst.length) });
      } else {
        reads.push({ read });
      }
    }
    return { inst, result: judged.result, lookups: lookupsOf(lookups, inst), ...(judged.reads ? { reads } : {}) };
  };
  return (inst: string): Judgement => {
    const fits = unspelled(inst);
    for (let k = 0; fits && k < kept.length; k++) {
      const alike = kept[k]!;
      if (!lookupsHold(model, alike.lookups, alike.inst, inst)) continue;
      if (k > 0) kept.unshift(...kept.splice(k, 1));
      if (alike.reads === undefined) return { result: alike.result, message: message(alike.result, undefined), gap: false };
      const reads: InstanceRead[] = [];
      for (const { read, suffix } of alike.reads) {
        reads.push(suffix === undefined ? { ...read } : { ...read, symbol: `${inst}${suffix}` });
      }
      return { result: alike.result, message: message(alike.result, reads), gap: false, reads };
    }
    const { value: judged, lookups } = recordingLookups(() => judgeConstraint(model, reading, expr, pass, undefined, inst));
    const alike = fits ? keep(inst, judged, lookups) : undefined;
    if (alike !== undefined) {
      kept.unshift(alike);
      if (kept.length > MAX_READ_ALIKE) kept.pop();
    }
    return judged;
  };
}

/** The {@link SpecialisationInstance.cause} of a judged row: set on an `unknown` that abstained (A.9). */
function causeOf(judged: Judgement): InstanceAbstention | undefined {
  return judged.result === 'unknown' ? (judged.abstention ?? judged.cause) : undefined;
}

/** A name a target is read through: the specialiser standing for a measure. */
interface Bound {
  featureId: ElementId;
  /** The scalar value, as the scalar scope would answer it. */
  value: unknown;
  /** That value's exact reading, when it has one ({@link ScalarAnswer.exact}). */
  exact?: Rational;
  /** The same value as a quantity, for the unit-aware path (absent for a boolean). */
  quantity?: Quantity;
  /**
   * The derivation a defining equation gives the feature (CV-17), which its
   * own derivation record cannot carry: it states no value to derive.
   */
  derivation?: FeatureDerivation;
}

/** What one pass of the pipeline made of a constraint. */
interface Judgement {
  result: 'satisfied' | 'violated' | 'unknown';
  message: string;
  /**
   * True when the answer is unknown only because a referenced value is
   * missing — not a refusal, not a parse failure — so reading the body
   * through a specialiser of the missing measure may answer it.
   */
  gap: boolean;
  /** Set on an `unknown` that is a tie no exact reading decides ({@link ConstraintCheck.tie}). */
  tie?: true;
  /** The values the reading read through a binding (F5), for the witness and the value-source clause. */
  reads?: InstanceRead[];
  /** The two sides in SI, where the unit-aware reading of a carried value compared them ({@link ConstraintCheck.sides}). */
  sides?: ConstraintSides;
  /** Why a per-instance reading abstained (A.9), for the context row's sentence. */
  abstention?: InstanceAbstention;
  /** The A.9 sentence, when {@link abstention} or {@link cause} is set. */
  abstentionSentence?: string;
  /**
   * The A.9 kind of an `unknown` whose body read a name a per-instance read
   * found no value for ({@link namedAbstention}): the row's
   * {@link SpecialisationInstance.cause}.
   */
  cause?: InstanceAbstention;
  /**
   * A `violated` the unit-aware reading decided, read again with some names
   * put to other quantities (`put`, before the judgement's own bindings):
   * how {@link breakingRead} names a read that carries a unit. Never
   * serialised, never a verdict.
   */
  requote?: (put: (name: string) => Quantity | undefined) => 'satisfied' | 'violated' | 'unknown';
  /** Beside {@link requote}: the quantity that reading reads a name as. Never serialised. */
  quote?: (name: string) => Quantity | undefined;
}

/**
 * The one pipeline every constraint is judged by — unit-aware first, then the
 * refusals, then the scalar path — with `bindings` naming the features that
 * stand for some of its names (a target read through a specialiser). A target
 * read in another context is judged by exactly the rules its own context
 * would be: a second, scalar-only evaluator here would hand a dimensioned
 * specialiser the raw-magnitude verdict the refusals exist to prevent.
 *
 * The same holds for a feature fixed by an asserted equation in the
 * constraint's OWN context: it is bound exactly as a specialiser is (see
 * {@link equationBindings}), so `e >= 45.0` beside `assert constraint { e ==
 * capacity / power }` is not the unit-blind 0.98 < 45 the scalar scope alone
 * answered, while the same estimate read from another package was refused.
 */
function judgeConstraint(
  model: Model,
  el: ElementRecord,
  expr: string,
  pass: ScalarPass,
  bindings?: ReadonlyMap<string, Bound>,
  inst?: string,
): Judgement {
  // A body that reads a name its own element declares, which the owner's scope
  // answers with another feature, is read by no surface (shadowedNamesOf).
  const shadowed = shadowedNamesOf(model, el, namesIn(expr));
  if (shadowed.length > 0) {
    return { result: 'unknown', message: `Could not evaluate: ${shadowedSentence(model, el, shadowed)}`, gap: false };
  }
  const local = equationBindings(model, el, expr, pass, bindings, inst);
  if ('reason' in local) return { result: 'unknown', message: `Could not evaluate: ${local.reason}`, gap: false };
  // The equation a feature is bound FROM is judged against that binding too,
  // as every other check is. A kind relabels a dimensionless derivation
  // (`endurance : DurationValue` over unitless Real inputs is 3544.62 s), and
  // its `==` with the dimensionless side it came from is the bare-literal
  // contract, which the scalar path below reads in the declared unit. Leaving
  // the defined name unbound instead made a CHAIN's equation (`e == capacity2
  // / power`, `capacity2` itself fixed by one) an `unresolved` the bare-literal
  // refusal then read as a bare number: the definition refused by its input.
  const all = local.bindings.size === 0 ? bindings : new Map([...(bindings ?? []), ...local.bindings]);
  const judged = judgeBound(model, el, expr, pass, all, inst);
  // The scalar path above records the values it read per instance; a body the
  // unit-aware reader alone decides (a unit literal applied to a computed
  // operand) has none, so the witness is filled from the unit-aware reading.
  // A read of a feature by its own symbol (the end copy of a binding) is no instance read: a body
  // with those alone is filled from the unit-aware reading too.
  const ownOnly = judged.reads?.every((r) => r.symbol === pass.definitions.qualifiedNameOf(r.featureId)) ?? true;
  const ur = ownOnly ? unitReads(model, el, pass, namesIn(expr), inst) : undefined;
  const withReads = ur !== undefined ? { ...judged, reads: [...(judged.reads ?? []), ...ur] } : judged;
  // An equation that fixes a valueless feature is not a check that passed
  // but a definition that was read: say what it fixed the feature to — as
  // the quantity the equation derives, so `640 [Wh] / 650 [W]` reads 3544.62 s,
  // not the 0.984615 that is hours to no one. A reading through a specialiser
  // is a check of the target, never a definition.
  if (withReads.result !== 'satisfied' || bindings) return withReads;
  const defines = definitionMessage(model, el, local.bindings, pass);
  return defines ? { ...withReads, message: defines } : withReads;
}

type Checked = { rev: number; pass: ScalarPass; of: Map<string, CheckedRead>; units: Map<string, Stored | undefined> };
function checkedOf(model: Model): Checked {
  let kept = CHECKED.get(model);
  if (kept === undefined || kept.rev !== model.rev) CHECKED.set(model, (kept = { rev: model.rev, pass: newPass(model), of: new Map(), units: new Map() }));
  return kept;
}

/**
 * How the check reads `name` in `contextId`, as `name == name` there: `refused` where that is undecided, and not for want of a
 * value in the text ({@link Judgement.gap}); `si`, the number it has in the part the name is of, where a binding gives it one
 * there. What runs a behaviour reads values by the same names, gives none the check refuses and no other number.
 */
export function checkedRead(model: Model, contextId: ElementId, name: string): CheckedRead {
  const kept = checkedOf(model);
  const key = `${contextId} ${name}`;
  let hit = kept.of.get(key);
  if (hit === undefined) {
    const said = /['#()[\]]/.test(name) ? name : exprRef(name); // `max load` has no quotes here, and a formula needs them
    const expression = `${said} == ${said}`;
    const el: ElementRecord = { id: `${contextId}~read`, eClass: 'ConstraintUsage', ownerId: contextId, attrs: { expression } };
    if (usageOwnedRefusal(model, el, [name]) !== undefined) hit = { refused: true };
    else {
      const judged = judgeConstraint(model, el, expression, kept.pass);
      const read = judged.reads?.find((r) => r.path === name);
      const si = read?.value;
      // A temperature in [°C] has no `==`, and is ordered all the same.
      const ordered = `${said} <= ${said}`;
      const refused =
        judged.result === 'unknown' && !judged.gap && judgeConstraint(model, { ...el, attrs: { expression: ordered } }, ordered, kept.pass).result === 'unknown';
      hit = { refused, ...(typeof si === 'number' ? { si } : {}), ...(read === undefined ? {} : { read }) };
      const itself = { ...el, attrs: { expression: said } };
      if (!refused) hit.holds = () => ((r) => (r === 'unknown' ? undefined : r === 'satisfied'))(judgeConstraint(model, itself, said, kept.pass).result);
    }
    kept.of.set(key, hit);
  }
  return hit;
}

/** The unit the number is written in that the check reads for `name` in `contextId` ({@link unitsRead}), for what runs a behaviour. */
export function unitReadIn(model: Model, contextId: ElementId, name: string): Stored | undefined {
  const { pass, units } = checkedOf(model);
  const key = `${contextId} ${name}`;
  if (!units.has(key)) {
    const el: ElementRecord = { id: `${contextId}~read`, eClass: 'ConstraintUsage', ownerId: contextId, attrs: {} };
    units.set(key, unitsRead(model, (n) => pass.definitions.scope(contextId, 'all').get(n), pass.memo, () => true, combinedAnswer(model, el, pass))(name));
  }
  return units.get(key);
}

/** Does the check find `expression` true, written in `contextId`? No where it is false there, or undecided. */
export function checkedHolds(model: Model, contextId: ElementId, expression: string): boolean {
  const el: ElementRecord = { id: `${contextId}~holds`, eClass: 'ConstraintUsage', ownerId: contextId, attrs: { expression } };
  return usageOwnedRefusal(model, el, []) === undefined && judgeConstraint(model, el, expression, checkedOf(model).pass).result === 'satisfied';
}

interface CheckedRead {
  refused: boolean;
  /** For a name of a true or false: which it is there, where the check says. */
  holds?: () => boolean | undefined;
  si?: number;
  /** All that is known of {@link si}: its exact value, and what it is counted in. */
  read?: InstanceRead;
}
/**
 * Why a name `expression` reads in `contextId` has no value: the model gives it two there, by an equation and by a binding
 * ({@link definedAgainstHere}), or gives them to one its value is computed from. `undefined` where no name does.
 */
export function twoValuesIn(model: Model, contextId: ElementId, expression: string): string | undefined {
  if (!hasUserBindings(model)) return undefined;
  const { pass } = checkedOf(model);
  const names = pass.definitions.denote(contextId);
  const seen = new Set<string>();
  const queue = [...relationNamesOf(expression)];
  while (queue.length > 0) {
    const n = queue.pop()!;
    if (seen.has(n)) continue;
    seen.add(n);
    const f = names.get(n)?.feature;
    if (f === undefined) continue;
    const against = definedAgainstHere(model, contextId, n, pass);
    if (against !== undefined) return against.abstention?.sentence ?? `${n} is given two values`;
    const text = statedValueOf(model, f);
    const within = n.includes('.') ? n.slice(0, n.lastIndexOf('.') + 1) : '';
    if (typeof text === 'string') queue.push(...(quantityRefsIn(text) ?? []).map((m) => within + m));
  }
  return undefined;
}
const CHECKED = new WeakMap<Model, Checked>();

/** Why a body that holds a call, an arrow or a qualified name no lane reads is not read ({@link exprRefusal}). */
function constructRefusal(model: Model, el: ElementRecord, node: ExprNode): string | undefined {
  return exprRefusal(node, (q) => {
    const hit = el.ownerId != null ? resolveFullName(model, q, el.ownerId) : model.resolveQualifiedName(q);
    if (hit !== undefined) return hit.eClass;
    // A user enumeration's literals are no elements this mapper holds: `Mode::on` whose `Mode` is an
    // enumeration definition is one, and the sentence says so.
    const cut = q.lastIndexOf('::');
    if (cut < 0) return undefined;
    const owner = el.ownerId != null ? resolveFullName(model, q.slice(0, cut), el.ownerId) : undefined;
    return owner?.eClass === 'EnumerationDefinition' ? 'EnumerationLiteral' : undefined;
  })?.detail;
}

/** A body that reads a qualified name in another unit than what stands beside it ({@link hasNameApart}), with the sentence for it. */
class NameApart extends Error {}

/** The pipeline of {@link judgeConstraint} over one set of bindings. */
function judgeBound(
  model: Model,
  el: ElementRecord,
  expr: string,
  pass: ScalarPass,
  bindings?: ReadonlyMap<string, Bound>,
  inst?: string,
): Judgement {
  const { memo } = pass;
  // The instance the relation is read in (A.2.7): the owner's own, when the
  // model writes bindings — or the instance a group row names (F7). The
  // unit-aware path reads per instance only then (`instances`), as the scalar
  // scope does ({@link combinedAnswer}).
  const at = inst ?? (readsPerInstance(model) && el.ownerId != null ? pass.definitions.instanceNameOf(el.ownerId) : undefined);
  const uaOpts: ConstraintQuantityOptions = {
    memo,
    ...(bindings ? { bind: (name: string) => bindings.get(name)?.quantity } : {}),
    ...(at !== undefined ? { instances: true, instance: at } : {}),
  };

  /** The body with its literals, a qualified name beside a quantity among them ({@link lowerQualifiedBody}). */
  const withLiterals = (): ReturnType<typeof parseRelationBody> => {
    const written = parseRelationBody(expr);
    return written && lowerQualifiedBody(model, written, el.ownerId ?? el.id);
  };
  let node;
  try {
    node = lowerQualifiedLiterals(model, parseExpr(expr), el.ownerId ?? el.id);
    // A qualified name in another unit than what stands beside it has no scalar reading, as a `[unit]` in the body has none.
    if (hasNameApart(node)) throw new NameApart(exprRefusal(node)!.detail);
  } catch (e) {
    // The scalar grammar rejects unit literals (`2000 [kg]`); retry with the
    // unit-aware evaluator before giving up. When the text does carry a
    // bracket, the unit-aware reason is the real one — "Unexpected character
    // '['" told the author the intended syntax was illegal.
    const ua = unitAwareVerdict(model, el, expr, uaOpts);
    if ('gap' in ua) {
      const lowered = withLiterals();
      const unread = lowered?.resolved && decidedRefusal(model, el, ua, expr, lowered.node, pass, uaOpts, bindings, lowered.literals);
      if (unread) return { result: 'unknown', message: unread, gap: false };
      return abstainedRead(model, el, pass, bindings, namesIn(expr), at) ?? ua;
    }
    // A value a binding carries into the instance, as the quantity it is
    // ({@link carriedVerdict}): the body has no scalar reading to fall back on.
    if (at !== undefined && !isRefusalReason(ua.reason) && ua.reason !== 'parse') {
      const carried = carriedVerdict(model, el, expr, pass, uaOpts, bindings, namesIn(expr), combinedAnswer(model, el, pass, at), at, () => {
        const lowered = withLiterals();
        return (lowered?.resolved && unreadRefusal(model, el, lowered.node, pass, bindings, lowered.literals)) || undefined;
      });
      if (carried !== undefined && 'result' in carried) return carried;
    }
    if (e instanceof NameApart && !isRefusalReason(ua.reason)) return { result: 'unknown', message: `Could not evaluate: ${e.message}`, gap: true };
    if ((!expr.includes('[') && !(e instanceof NameApart)) || ua.detail === undefined) {
      return { result: 'unknown', message: `Could not parse expression: ${(e as Error).message}`, gap: false };
    }
    if (ua.reason === 'parse') {
      // Both parsers refused, but the bracket is not the fault: the body
      // mixes a legal unit literal with syntax neither grammar has (a call
      // such as `DurationOf(x) <= 48 [h]`, an index, a string).
      return {
        result: 'unknown',
        message:
          'Could not evaluate: the body combines a unit literal with syntax the unit-aware evaluator does not ' +
          `support (a call, an index or a string literal) — the \`[unit]\` itself is legal; ${ua.detail}`,
        gap: false,
      };
    }
    // Gate (e) holds on a body with `[unit]` literals as on any other — `e >=
    // 45.0 and e <= 1.0 [h]` compares a derived duration with a bare number —
    // and is asked where the scalar branch below asks it: after the refusals.
    // A literal whose unit could not be lowered is no bare number, and is left
    // to the reason above, as the solver lane leaves it.
    const lowered = isRefusalReason(ua.reason) ? undefined : withLiterals();
    const refusal =
      lowered?.resolved && derivedBareLiteralRefusal(model, el, lowered.node, pass, bindings, lowered.literals);
    if (refusal) return { result: 'unknown', message: refusal, gap: false };
    if (ua.reason === 'unresolved') {
      const qualified = lowered && constructRefusal(model, el, lowered.node);
      if (qualified !== undefined) return { result: 'unknown', message: `Could not evaluate: ${qualified}`, gap: true };
      // A name it lacks is a feature chain: say why, as the scalar branch below
      // says it of the same chain in a body without a `[unit]` — one reason
      // for one chain, which the solver lane refuses it by too.
      const own = combinedAnswer(model, el, pass, at);
      const scope: Scope = (name) => {
        const bound = bindings?.get(name);
        return bound !== undefined ? bound.value : own(name)?.value;
      };
      const chains = chainCauses(model, el, namesIn(expr), scope, pass);
      if (chains) return { result: 'unknown', message: `Could not evaluate: ${chains}`, gap: true };
    }
    return {
      result: 'unknown',
      message: `Could not evaluate: ${ua.detail}`,
      gap: ua.reason === 'unresolved',
      ...(ua.reason === 'tie' ? { tie: true as const } : {}),
    };
  }

  // UNIT-AWARE FIRST, scalar as the fallback. The scalar evaluator is
  // unit-blind: it compares raw magnitudes, so `640 [Wh]` against `650 [W]`
  // and `45 [min]` produced a confident, WRONG verdict, and the unit-aware
  // evaluator was only consulted once the scalar one had already failed.
  // Unit-aware goes first now; but it answers `unknown` for a dimensioned
  // feature compared with a bare literal (`mtow [kg] <= 25.0` — a unit
  // literal in the body, `<= 25.0 [kg]`, now parses and reaches it verbatim,
  // yet a bare literal is still what most bodies spell), so the scalar path
  // remains the fallback for exactly those, not a hard switch.
  const ua = unitAwareVerdict(model, el, expr, uaOpts);
  if ('gap' in ua) {
    const unread = decidedRefusal(model, el, ua, expr, node, pass, uaOpts, bindings);
    if (unread) return { result: 'unknown', message: unread, gap: false };
    return abstainedRead(model, el, pass, bindings, referencedNames(node), at) ?? ua;
  }
  // A reasoned refusal is not a gap the scalar path may fill: arithmetic on
  // an offset scale (`dT == t2 - t1` in °C), a derived feature whose
  // dimension disagrees with its type, and a comparison of two genuinely
  // different dimensions (`d [m] >= t [s]` — `dimension-clash`) all read as
  // plausible raw magnitudes there, and that is precisely the wrong answer
  // being refused. `dimension` is deliberately NOT a refusal: it is the same
  // predicate with a DIMENSIONLESS side (`mtow [kg] <= 25.0`), the
  // bare-literal contract, where reading the literal in the feature's
  // declared unit is what the author meant — that is the fallback below.
  // Definitions nested past the cap (`depth`) are refused too: the scalar
  // path below has no value past it either, and once read on to the raw
  // number of a dimensioned chain. The membership test lives in units-eval,
  // beside the reasons themselves.
  if (isRefusalReason(ua.reason)) {
    return {
      result: 'unknown',
      message: `Could not evaluate: ${ua.detail}`,
      gap: false,
      ...(ua.reason === 'tie' ? { tie: true as const } : {}),
    };
  }

  // Scope from the owner (subject context) merged with the constraint itself.
  const combined = combinedAnswer(model, el, pass, at);
  const answered = new Map<string, ScalarAnswer | undefined>();
  const own = (name: string): ScalarAnswer | undefined => {
    if (!answered.has(name)) answered.set(name, combined(name));
    return answered.get(name);
  };
  // Each number with its exact reading, so a tie is decided by the decimals
  // written, as the unit-aware path decides it (the tie rule of ./exact):
  // `mass < 25.0` at 25 kg is violated, `x + 0.2 > 0.3` at 0.1 too.
  const exact: ExactScope = (name) => {
    const bound = bindings?.get(name);
    return bound !== undefined ? bound.exact : own(name)?.exact;
  };

  // ONE EXPRESSION ON BOTH SIDES: a tautology fixes nothing and holds wherever
  // both sides have a value, so it is satisfied without a value for the names
  // it reads — `x - x == 0.0`, `y / 2.0 == y / 2.0`, `2.0 ^ y == 2.0 ^ y`
  // ({@link identicallyEqual}, N2), each of which the unit-aware reader above
  // could not judge for want of a value. Read only after the unit gate
  // (decision 5): both sides of one dimension and no refusal reason on either,
  // so a dimension clash and an offset (°C) operand stay unknown, and only
  // where the unit-aware reader decided nothing at all. A divisor or base is
  // exactly nonzero only where the model's own reading of it is
  // ({@link provenNonzero}, from the same exact scope the tie rule reads).
  if (
    ua.verdict === 'unknown' &&
    !isRefusalReason(ua.reason) &&
    node.kind === 'binary' &&
    (node.op === '==' || node.op === '=') &&
    sidesAgreeInDimension(model, el, node.left, node.right, uaOpts) &&
    identicallyEqual(node.left, node.right, (n) => provenNonzero(n, exact))
  ) {
    const reads = collectReads(model, el, pass, referencedNames(node), own, at);
    return {
      result: 'satisfied',
      message: `Constraint satisfied${readsClause(model, reads)}`,
      gap: false,
      ...(reads ? { reads } : {}),
    };
  }

  // The bare-literal contract holds for a LITERAL-valued feature: its
  // declared unit is the unit the literal is read in. It does not hold for a
  // DERIVED feature — `endurance = capacity * fraction / power` is 2835.7 s
  // or 0.7877 Wh/W depending on who reads it, and the scalar path reads raw
  // magnitudes — so a derived dimensioned feature is never compared as a
  // bare number: answer unknown and name the repair. That is gate (e), the
  // rule every surface refuses such a body by.
  const refusal = derivedBareLiteralRefusal(model, el, node, pass, bindings, NO_MARKERS, own);
  if (refusal) return { result: 'unknown', message: refusal, gap: false };

  // A value a binding carries into the instance whose source carries a unit:
  // read in units with it ({@link carriedVerdict}). What the unit-aware
  // reading still cannot decide, the unit-blind reading below may not either
  // — nor a body over a carried number that is no reading of its feature's
  // unit ({@link ScalarAnswer.unconverted}): it abstains, never compares raw.
  const carried =
    at !== undefined
      ? carriedVerdict(model, el, expr, pass, uaOpts, bindings, referencedNames(node), own, at, () => unreadRefusal(model, el, node, pass, bindings, NO_MARKERS, own))
      : undefined;
  if (carried !== undefined && 'result' in carried) return carried;
  const unscaled =
    carried?.undecided ??
    (at !== undefined ? referencedNames(node).map((n) => own(n)?.unconverted).find((u) => u !== undefined) : undefined);
  const scope: Scope = (name) => {
    const bound = bindings?.get(name);
    return bound !== undefined ? bound.value : own(name)?.value;
  };
  const r = evaluateDecided(node, scope, exact);
  if ('unknown' in r && r.tie) {
    return { result: 'unknown', message: `Could not evaluate: ${tieSentence(r.tie)}`, gap: false, tie: true };
  }
  if ('unknown' in r) {
    // A value past the depth cap is refused, as the unit-aware path refuses
    // it: not a gap a specialiser may fill.
    const deep = tooDeep(node, scope, own);
    if (deep) return { result: 'unknown', message: `Could not evaluate: ${deep}`, gap: false };
    const abstain = namedAbstention(own, referencedNames(node));
    const message = `Could not evaluate: ${abstain?.sentence ?? constructRefusal(model, el, node) ?? unknownCause(model, el, referencedNames(node), scope, pass)}`;
    return {
      result: 'unknown',
      message,
      gap: true,
      ...(abstain ? { abstentionSentence: abstain.sentence, cause: abstain.kind } : {}),
    };
  }
  // This was read in the numbers as they are written, which two amounts in different units cannot be.
  const apart = carried === undefined ? derivedBareLiteralRefusal(model, el, node, pass, bindings, NO_MARKERS, own, true) : undefined;
  if (apart) return { result: 'unknown', message: apart, gap: false };
  if (unscaled !== undefined && (r.value === true || r.value === false)) {
    return { result: 'unknown', message: `Could not evaluate: ${unscaled}`, gap: false };
  }
  const reads = collectReads(model, el, pass, referencedNames(node), own, at);
  if (r.value === true) {
    return { result: 'satisfied', message: `Constraint satisfied${readsClause(model, reads)}`, gap: false, ...(reads ? { reads } : {}) };
  }
  if (r.value === false) {
    return { result: 'violated', message: `Constraint violated: ${expr}${readsClause(model, reads)}`, gap: false, ...(reads ? { reads } : {}) };
  }
  return { result: 'unknown', message: 'Expression did not evaluate to a boolean', gap: false };
}

/**
 * The abstention of a body the unit-aware reading decided, read at the
 * instance `at`, one of whose names the per-instance reading reads no value
 * of and abstains on (A.9) — an enclosing assert, a cap, two values: no
 * surface reads that name, so the verdict is the scalar reading's abstention,
 * in its sentence. The unit-aware reading has no rule for an enclosing
 * assert: a body that reads a DERIVED value (R1D's `s = load + x`, `cd { s <=
 * 10.0 }`) had it derived at the instance, x read at P's default past q1's
 * `assert constraint { p.x == 50.0 }`, and held at s = 5 in q1's p, where
 * the same quantity read directly (`c { load + x <= 10.0 }`) abstained, as
 * A.2.4 has every reading of it abstain (A-H1). `undefined` where every name
 * is read, or abstains for a reason the verdict does not stand on (a name a
 * specialiser stands for, or one read all the same).
 */
function abstainedRead(
  model: Model,
  el: ElementRecord,
  pass: ScalarPass,
  bindings: ReadonlyMap<string, Bound> | undefined,
  names: readonly string[],
  at: string | undefined,
): Judgement | undefined {
  if (at === undefined) return undefined;
  const own = combinedAnswer(model, el, pass, at);
  for (const name of new Set(names)) {
    if (bindings?.has(name)) continue;
    const a = own(name);
    if (a?.abstention === undefined || a.value !== undefined) continue;
    const { kind, sentence } = a.abstention;
    return { result: 'unknown', message: `Could not evaluate: ${sentence}`, gap: true, abstentionSentence: sentence, cause: kind };
  }
  return undefined;
}

/**
 * The verdict of a body that reads, per instance, a value a binding carries
 * whose source carries a unit ({@link ScalarAnswer.carried}, A.2.2). The
 * unit-aware reading reads no binding at a body's own names — its twin
 * `boundInInstanceQ` reads one only inside a derivation — so it left such a
 * body `unresolved`, and the unit-blind scalar reading decided it: `load <=
 * cap`, over the 20 [kg] q1's L carries into P's `load` and P's `cap =
 * 10000.0 [g]`, held as 20 <= 10000 on all four surfaces. Here the body is read
 * in units again, each such name standing for its quantity:
 *  - a verdict is the body's, with the witness the scalar reading read (each
 *    value in its feature's declared unit, and the value-source clause);
 *  - a refusal is the answer;
 *  - `dimension` (a bare literal beside it: the bare-literal contract, which
 *    the scalar reading reads in the declared unit) is left to the caller
 *    (`undefined`), as is a body that reads no such value;
 *  - anything else it still cannot read is `undecided`, with the sentence the
 *    caller abstains in should the unit-blind reading decide it.
 */
function carriedVerdict(
  model: Model,
  el: ElementRecord,
  expr: string,
  pass: ScalarPass,
  uaOpts: ConstraintQuantityOptions,
  bindings: ReadonlyMap<string, Bound> | undefined,
  names: readonly string[],
  own: (name: string) => ScalarAnswer | undefined,
  at: string,
  unread: () => string | undefined,
): Judgement | { undecided: string } | undefined {
  const carried = new Map<string, Carried>();
  for (const name of new Set(names)) {
    const a = own(name);
    // A name the per-instance reading abstains on (A.9: an enclosing assert,
    // a cap, two values) is read by no surface. The unit-aware reading has no
    // such rule — q1's `assert constraint { p.x == 50.0 [kg] }` is nothing to
    // it, and P's default x would be read past it (A-H1) — so it decides
    // nothing here.
    if (a?.abstention !== undefined) return undefined;
    if (a?.carried !== undefined) carried.set(name, a.carried);
  }
  const first = carried.values().next().value;
  if (first === undefined) return undefined;
  const ua = unitAwareVerdict(model, el, expr, {
    ...uaOpts,
    bind: (name) => (bindings?.has(name) ? bindings.get(name)!.quantity : carried.get(name)?.quantity),
  }, true);
  if ('gap' in ua) {
    const refused = unread();
    if (refused) return { result: 'unknown', message: refused, gap: false };
    const reads = collectReads(model, el, pass, names, own, at);
    const message = ua.result === 'satisfied' ? `Constraint satisfied${readsClause(model, reads)}` : `Constraint violated: ${expr}${readsClause(model, reads)}`;
    return { result: ua.result, message, gap: false, ...(reads ? { reads } : {}), ...(ua.sides ? { sides: ua.sides } : {}), ...(ua.requote ? { requote: ua.requote } : {}), ...(ua.quote ? { quote: ua.quote } : {}) };
  }
  if (isRefusalReason(ua.reason)) {
    return { result: 'unknown', message: `Could not evaluate: ${ua.detail}`, gap: false, ...(ua.reason === 'tie' ? { tie: true as const } : {}) };
  }
  if (ua.reason === 'dimension') return undefined;
  const q = first.quantity;
  const shown = `${q.magnitude}${q.unit !== undefined ? ` [${q.unit}]` : ` (${dimToString(q.dimension)}, coherent SI)`}`;
  return {
    undecided:
      `${first.name} is ${shown} in ${first.instance}, carried there by a binding, and the rest of the body has no ` +
      `reading in units here (${ua.detail ?? ua.reason}): a quantity is not compared as a raw number`,
  };
}

/** The exact reading of a number as the string the SMT gate compares (F5). */
function rationalText(r: Rational): string {
  return `${r.num}/${r.den}`;
}

/**
 * The values a body read through an instance of their own, taken from the
 * UNIT-AWARE reader (F5): a value the scalar reader cannot read — a unit
 * literal applied to a computed operand, xtrack's `r.total` — but the
 * unit-aware reader can. The witness's point, in the feature's stored
 * magnitude, with the SI exact reading beside it.
 */
function unitReads(
  model: Model,
  el: ElementRecord,
  pass: ScalarPass,
  names: readonly string[],
  inst?: string,
): InstanceRead[] | undefined {
  const definitions = pass.definitions;
  const root = el.ownerId ?? el.id;
  const at = inst ?? (el.ownerId != null ? definitions.instanceNameOf(el.ownerId) : undefined);
  if (at === undefined) return undefined;
  // Rebased as {@link collectReads} does, so a unit-only witness names the same
  // instance symbol the SMT gate checks ({@link DefiningEquations.instanceReadings}).
  const rebased = definitions.instanceReadings(el, names, at);
  const out: InstanceRead[] = [];
  for (const name of names) {
    const d = definitions.denote(root).get(name);
    if (!d) continue;
    const target = definitions.carrier(d.reader, d.feature);
    const symbol = rebased.get(name)?.symbol ?? definitions.symbolOf(d);
    if (symbol === definitions.qualifiedNameOf(target.id)) continue;
    const child = rebaseInstance(definitions, root, at, d.instance);
    const q = quantityAtInstance(model, target.id, pass.memo, child, definitions.readAt(root, name));
    if (!q) continue;
    const exact = siExact(q);
    out.push({
      path: name,
      featureId: target.id,
      symbol,
      value: q.magnitude,
      ...(exact !== undefined ? { exact: rationalText(exact), si: true as const } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

/** The first A.9 abstention among the answers the body read — its kind and sentence — or `undefined` (F5). */
function namedAbstention(
  answer: (name: string) => ScalarAnswer | undefined,
  names: readonly string[],
): { kind: InstanceAbstention; sentence: string } | undefined {
  for (const n of names) {
    const a = answer(n);
    if (a?.abstention !== undefined) return a.abstention;
  }
  return undefined;
}

/**
 * The values the body read through an INSTANCE of their own (F5) — a path the
 * verification lane reads by its own symbol (`{@link InstanceRead.symbol}`), the
 * witness's point. Each is the value the scalar scope read there, and, where it
 * came from a binding, the valued member that supplied it (`via`).
 */
function collectReads(
  model: Model,
  el: ElementRecord,
  pass: ScalarPass,
  names: readonly string[],
  answer: (name: string) => ScalarAnswer | undefined,
  inst?: string,
): InstanceRead[] | undefined {
  const definitions = pass.definitions;
  const root = el.ownerId ?? el.id;
  const at = inst ?? (readsPerInstance(model) && el.ownerId != null ? definitions.instanceNameOf(el.ownerId) : undefined);
  // The symbol a name is read by at the instance: the same rebase the
  // obligation's vars take ({@link DefiningEquations.instanceReadings}), so the
  // SMT same-point gate compares one spelling, not the owner's generic one.
  const rebased = at !== undefined ? definitions.instanceReadings(el, names, at) : undefined;
  const out: InstanceRead[] = [];
  for (const name of names) {
    const d = definitions.denote(root).get(name);
    if (!d) continue;
    const target = definitions.carrier(d.reader, d.feature);
    const symbol = rebased?.get(name)?.symbol ?? definitions.symbolOf(d);
    const a = answer(name);
    if (symbol === definitions.qualifiedNameOf(target.id)) {
      // A feature read by its own symbol is no per-instance read. Where a binding supplies its value
      // (the end copy of `bind p.load = L`) the witness prints it all the same, but as a value alone:
      // the source clause and the anchor name the reads that differ by instance.
      if (a?.via !== undefined && a.value !== undefined && typeof a.value !== 'object') {
        out.push({
          path: name,
          featureId: target.id,
          symbol,
          value: a.value as number | boolean | string,
          ...(a.exact !== undefined ? { exact: rationalText(a.exact) } : {}),
          ...(a.carried?.unit !== undefined ? { unit: a.carried.unit } : {}),
        });
      }
      continue;
    }
    if (a && a.value === undefined && a.via === undefined && at !== undefined) {
      // A value the scalar reader cannot read but the unit-aware reader can
      // (a unit literal applied to a computed operand): the witness's point.
      const child = rebaseInstance(definitions, root, at, d.instance);
      const q = quantityAtInstance(model, target.id, pass.memo, child, definitions.readAt(root, name));
      if (q) {
        const exact = siExact(q);
        out.push({
          path: name,
          featureId: target.id,
          symbol,
          value: q.magnitude,
          ...(exact !== undefined ? { exact: rationalText(exact), si: true as const } : {}),
        });
        continue;
      }
    }
    if (!a || a.value === undefined) continue;
    out.push({
      path: name,
      featureId: target.id,
      symbol,
      ...(typeof a.value === 'number' || typeof a.value === 'boolean' || typeof a.value === 'string' ? { value: a.value } : {}),
      ...(a.exact !== undefined ? { exact: rationalText(a.exact) } : {}),
      ...(a.carried?.unit !== undefined ? { unit: a.carried.unit } : {}),
      ...(a.via !== undefined
        ? {
            via: {
              bindingId: a.via.bindingIds[0]!,
              sourcePath: a.via.source,
              sourceSymbol: a.via.sourceSymbol,
              ...(a.via.sourceValue !== undefined ? { sourceValue: a.via.sourceValue } : {}),
              ...(a.via.sourceUnit !== undefined ? { sourceUnit: a.via.sourceUnit } : {}),
            },
          }
        : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

/** ` [kg]`, the unit a read's value is in where a binding carried it into the filled feature's declared unit. */
function unitSuffix(r: InstanceRead): string {
  return r.unit !== undefined ? ` [${r.unit}]` : '';
}

/**
 * The C.1 value-source clause appended to a decided own row read through a
 * binding: ` (q.p.m2 = -40 in H2::q::p, its load H2::q::L through H2::Q's
 * \`bind p.load = L\`)` — the binding named where it is written, as the
 * user's guide shows it. It named the instance the source is read in as the
 * binding's holder (X11's `through X11::q2's \`bind\``, of Q's binding read in
 * q2), and an agent looked there for a binding q2 does not write.
 */
function readsClause(model: Model, reads: InstanceRead[] | undefined): string {
  if (!reads) return '';
  const r = reads.find((x) => x.via !== undefined);
  if (!r || r.via === undefined || r.value === undefined) return '';
  const instance = r.symbol.slice(0, r.symbol.lastIndexOf('::'));
  const sourceName = r.via.sourcePath.slice(r.via.sourcePath.lastIndexOf('.') + 1);
  const b = model.get(r.via.bindingId);
  const ownerId = b?.ownerId ?? null;
  const l = ownerId != null ? bindingEndPath(model, b!.source?.[0], ownerId) : undefined;
  const rt = ownerId != null ? bindingEndPath(model, b!.target?.[0], ownerId) : undefined;
  const through =
    ownerId != null && l !== undefined && rt !== undefined
      ? `${effectiveQualifiedName(model, ownerId)}'s \`bind ${l} = ${rt}\``
      : `${r.via.sourceSymbol.slice(0, r.via.sourceSymbol.lastIndexOf('::'))}'s \`bind\``;
  return ` (${r.path} = ${String(r.value)}${unitSuffix(r)} in ${instance}, its ${sourceName} ${r.via.sourceSymbol} through ${through})`;
}

/**
 * "Constraint satisfied: defines e = 3544.62 [s]" for an asserted equation
 * that fixes a valueless feature of its owner, or `undefined` for any other
 * constraint. The value is the feature's binding — the quantity the equation
 * derives, shown as {@link displayOf} shows an estimate. Where a stated value
 * of the same name answers the scope first, so nothing was bound, it prints
 * what the scope answers, as it always did.
 */
function definitionMessage(
  model: Model,
  el: ElementRecord,
  local: ReadonlyMap<string, Bound>,
  pass: ScalarPass,
): string | undefined {
  const defined = definedFeatureOf(model, el);
  const name = defined ? pass.definitions.nameOf(defined) : undefined;
  if (!name) return undefined;
  const bound = local.get(name);
  if (bound) {
    const shown = displayOf(bound);
    if (typeof shown.value !== 'number') return undefined;
    return `Constraint satisfied: defines ${name} = ${shown.value}${shown.unit ? ` [${shown.unit}]` : ''}`;
  }
  const value = combinedAnswer(model, el, pass)(name)?.value;
  return typeof value === 'number' ? `Constraint satisfied: defines ${name} = ${Number(value.toPrecision(6))}` : undefined;
}

/* ─────────────── A feature fixed by an asserted equation in the constraint's own context ─────────────── */

/**
 * A valueless feature an asserted equation may fix, and the context the
 * equation is read in — where it is written, unless `site` says that is
 * elsewhere: a definition written in `site` and read in `contextId`, over
 * the names there, because the context changes what it reads.
 */
interface EquationSite {
  contextId: ElementId;
  feature: ElementRecord;
  site?: ElementId;
}

/**
 * The bindings for the bare names a body reads that the scalar scope answers
 * through {@link valueDefinedByEquation} — a feature that states no value but
 * is fixed by an asserted equation in the constraint's own context — each read
 * by {@link readSpecialiser}, the reading a specialiser fixed the same way gets
 * when the target is in another package. Names `taken` by a specialiser are
 * left to it.
 *
 * The scalar scope reads such a feature unit-blind (`e == capacity / power`
 * over 640 Wh and 650 W is 0.9846) and the unit-aware scope does not read it at
 * all, so before this a constraint beside the equation compared the raw
 * magnitude — `e >= 45.0` violated, `e >= 45.0 [min]` unknown — where the same
 * estimate read through a specialiser was refused and judged respectively.
 *
 * A refusal, and a dimensioned value with no quantity, are the answer (the
 * `reason`); a feature whose equation yields no value at all is left unbound,
 * so the body stays the gap it was and a target is still read through the
 * features that specialise its measure.
 */
function equationBindings(
  model: Model,
  el: ElementRecord,
  expr: string,
  pass: ScalarPass,
  taken?: ReadonlyMap<string, Bound>,
  inst?: string,
): { bindings: Map<string, Bound> } | { reason: string } {
  const bindings = new Map<string, Bound>();
  for (const name of bareNamesIn(expr)) {
    if (taken?.has(name)) continue;
    const site = equationSiteOf(model, el, name, pass);
    // Read in an instance whose enclosing asserts give the feature no value —
    // two values, or another `default` (U7) — the equation beside it is not
    // its value there either (LE: P's `x == 3.0` and q1's `p.x == 50.0`): the
    // instance's own reading abstains on it.
    if (site && inst !== undefined) {
      const defined = assertDefinitionIn(model, site.feature, inst);
      if (defined !== undefined && 'abstain' in defined) continue;
    }
    if (!site) {
      // No equation: a binding may hold it to a derived value, read the same way.
      const held = boundSiteOf(model, el, name, pass);
      if (!held) continue;
      const refusal = refusalSentence(held.derivation, name, false);
      if (refusal) return { reason: refusal };
      const value = held.derivation.q ? siValue(held.derivation.q) : held.derivation.b;
      if (value === undefined) continue;
      const exact = held.derivation.q ? siExact(held.derivation.q) : undefined;
      bindings.set(name, {
        featureId: held.feature.id,
        value,
        ...(exact ? { exact } : {}),
        ...(held.derivation.q ? { quantity: held.derivation.q } : {}),
        derivation: held.derivation,
      });
      continue;
    }
    const read = readSpecialiser(model, site.feature, name, pass, site, readInstanceOf(el, name, pass, inst));
    if ('bound' in read) bindings.set(name, read.bound);
    else if (!read.valueless) return { reason: read.reason };
  }
  // A chain to a feature its asserted definition fixes, where the chain reads
  // it ({@link valueThroughChain}): bound the same way, from where it is defined.
  const contexts = scopesOf(el);
  // The instance the relation is read in, as {@link judgeBound} reads it.
  const at = inst ?? (readsPerInstance(model) && el.ownerId != null ? pass.definitions.instanceNameOf(el.ownerId) : undefined);
  for (const name of namesIn(expr)) {
    if (!name.includes('.') || taken?.has(name)) continue;
    const end = pass.definitions.chainDefinition(contexts, name);
    // Nor at the instance the chain ends in, where enclosing asserts give the
    // feature two values or another `default` (LE's package `q1.p.x`, which P's
    // `x == 3.0` and q1's `p.x == 50.0` both define): read there, it abstains,
    // as q1's p's own rows do. An asserted relation is still checked against
    // the definition it meets (q1's `p.x == 50.0` against P's 3, violated): the
    // contradiction is the model's, and is reported.
    // A throw leaves the name to the scope, whose read contains it (A.2.9).
    if (end && at !== undefined && !isAsserted(el)) {
      let defined: ReturnType<typeof assertDefinitionIn> | 'threw';
      try {
        defined = assertDefinitionIn(model, end.feature, `${at}::${name.split('.').slice(0, -1).join('::')}`);
      } catch {
        defined = 'threw';
      }
      if (defined === 'threw' || (defined !== undefined && 'abstain' in defined)) continue;
    }
    if (!end) {
      // A chain an enclosing asserted equation defines by its dotted path
      // (`assert constraint { p.x == 3.0 }`, {@link DefiningEquations.reachingAssert}):
      // bound from that equation, read at the usage the chain ends in.
      const link = pass.definitions.chain(contexts, name);
      const leaf = link?.via !== undefined ? pass.definitions.nameOf(link.feature) : undefined;
      // Through a renamed redefinition only where the path names each link by
      // its own name, here or where the text is written (Q's `p.x` read in q
      // over q's `pp :>> p`); a name written outside for one q redefines is
      // no member of q (H3: `q.p.x` stays unread).
      const written = model.get(el.id)?.ownerId;
      const spelled =
        link?.spelled === true ||
        (written != null && written !== el.ownerId && pass.definitions.chain([written, el.id], name)?.spelled === true);
      if (!link || link.via === undefined || leaf === undefined) continue;
      if (!pass.definitions.reachingAssert(link.via, leaf, spelled)) {
        // The chain reads a part a DEFINITION declares (`part def H { part p : P; } part h : H;`), so the
        // reach-out from that part stops at the definition and never meets an equation written where the
        // name is read, with its whole path spelled through the usage (`assert { h.p.x == 3.0 }`). One that
        // reads no name is a fact of the reading context, the same in every instance it stands for: read
        // there, the spelled path as reachingAssert reads one.
        const spelledEqs = contexts.flatMap((c) => pass.definitions.of(c, name).map((equation) => ({ c, equation })));
        // Not a feature a binding or a stated value fixes (reachingAssert's own rule): there the equation is
        // a check against that value, not a definition of it.
        const fixedEnds = bindingEndsOf(model);
        const fixed = (g: ElementRecord): boolean => fixedEnds.has(g.id) || (g.attrs.value !== undefined && g.attrs.value !== null);
        if (
          spelledEqs.length > 0 &&
          ![link.feature, ...redefinedClosure(model, link.feature)].some(fixed) &&
          spelledEqs.every(({ equation }) => namesReadIn(equation.definition).length === 0)
        ) {
          const defined = defineIn(model, spelledEqs[0]!.c, link.feature, name, spelledEqs.map(({ equation }) => equation), pass);
          if (defined.value !== undefined) {
            bindings.set(name, { featureId: link.feature.id, value: defined.value, ...(defined.exact !== undefined ? { exact: defined.exact } : {}) });
          }
        }
        continue;
      }
      const read = readSpecialiser(model, link.feature, name, pass, { contextId: link.via, feature: link.feature });
      if ('bound' in read) bindings.set(name, read.bound);
      else if (!read.valueless) return { reason: read.reason };
      continue;
    }
    const read = readSpecialiser(
      model,
      end.feature,
      name,
      pass,
      { contextId: end.at, feature: end.feature, ...(end.at !== end.site ? { site: end.site } : {}) },
      readInstanceOf(el, name, pass, inst) ?? (at !== undefined ? `${at}::${name.split('.').slice(0, -1).join('::')}` : undefined),
    );
    if ('bound' in read) bindings.set(name, read.bound);
    else if (!read.valueless) return { reason: read.reason };
  }
  return { bindings };
}

/**
 * The instance a name the relation `el` reads is read at — read for the
 * instance `inst` of its owner, where given (A.2): the one the name's
 * denotation in the owner's scope names, rebased onto `inst` as the scalar
 * scope rebases it ({@link answerFor}) — q's p for `q.p.x` read in the
 * package, never P, where P's `x == 3.0` is written (RBB). `undefined` where
 * the owner's scope denotes no such name.
 */
function readInstanceOf(el: ElementRecord, name: string, pass: ScalarPass, inst?: string): string | undefined {
  if (el.ownerId == null) return undefined;
  const den = pass.definitions.denote(el.ownerId).get(name);
  if (!den) return undefined;
  return inst !== undefined ? rebaseInstance(pass.definitions, el.ownerId, inst, den.instance) : den.instance;
}

/**
 * {@link boundOf} for a name a body reads, in the contexts the scalar scope
 * reads it in — `undefined` where a stated value of that name answers first.
 */
function boundSiteOf(
  model: Model,
  el: ElementRecord,
  name: string,
  pass: ScalarPass,
): { feature: ElementRecord; derivation: FeatureDerivation } | undefined {
  const contexts = scopesOf(el);
  for (let i = 0; i < contexts.length; i++) {
    const held = boundOf(model, contexts[i]!, name, pass);
    if (!held) continue;
    return contexts.slice(0, i + 1).some((c) => idsIn(pass, c).has(name)) ? undefined : held;
  }
  return undefined;
}

/**
 * The equation the scalar scope would read `name` through, mirroring
 * {@link combinedScope}: the owner's scope first, then the constraint's own,
 * and in each a stated value of that name (anywhere {@link featureIdsFor}
 * reaches) before an equation — `undefined` when one answers it first. A
 * definition the context inherits is read where it is written when the
 * context changes nothing it reads, and in the context, over its own names,
 * when it does ({@link DefiningEquations.definitionReadIn}).
 */
function equationSiteOf(model: Model, el: ElementRecord, name: string, pass: ScalarPass): EquationSite | undefined {
  const contexts = scopesOf(el);
  for (let i = 0; i < contexts.length; i++) {
    const contextId = contexts[i]!;
    const feature = pass.definitions.feature(contextId, name);
    if (!feature || writesStandingDefault(model, feature)) continue;
    // An enclosing context's dotted asserted equation ({@link DefiningEquations.reachingAssert}) is read here.
    const read =
      pass.definitions.of(contextId, name).length > 0
        ? { site: contextId, at: contextId }
        : (pass.definitions.definitionReadIn(contextId, name) ??
          (pass.definitions.reachingAssert(contextId, name) !== undefined ? { site: contextId, at: contextId } : undefined));
    if (read === undefined) continue;
    const shadowed = contexts.slice(0, i + 1).some((c) => idsIn(pass, c).has(name));
    if (shadowed) return undefined;
    return { contextId: read.at, feature, ...(read.at !== read.site ? { site: read.site } : {}) };
  }
  return undefined;
}

/* ─────────────── Why a feature chain a body reads has no value ─────────────── */

/** Why one of `names`, as `el` reads them, has no number told, where the reading leaves it open ({@link whyLeftOpen}). */
export function leftOpenIn(model: Model, el: ElementRecord, names: readonly string[]): string | undefined {
  return names.flatMap((n) => { const f = named(model, el, n)?.at(-1); return (f && whyLeftOpen(model, [f.id, ...redefinedClosure(model, f).map((g) => g.id)])) ?? []; })[0];
}

/**
 * The reason a body the scalar scope could not evaluate is unknown: when
 * every name it lacks is a dotted feature chain that ends at a feature
 * declared without a value, one {@link chainCause} per chain; otherwise the
 * generic sentence. A requirement on a configuration item reads its subject's
 * features (`coordination.areaUnderWatchFraction >= 0.9` over `subject
 * coordination : MemberCoordinationSoftware`), and "a referenced value is
 * unknown" named neither the value nor where it is missing.
 */
function unknownCause(
  model: Model,
  el: ElementRecord,
  names: readonly string[],
  scope: Scope,
  pass: ScalarPass = newPass(model),
): string {
  const lacking = [...new Set(names)].filter((n) => scope(n) === undefined);
  // Only a reading of the model withholds a variation's values.
  for (const n of writtenModel(model) === model ? [] : lacking) {
    const chosen = el.ownerId === null ? undefined : variantsGive(model, pass, el.ownerId, n);
    if (chosen !== undefined) return `\`${n}\` ${chosen}`;
  }
  const open = leftOpenIn(model, el, lacking);
  if (open !== undefined) return open;
  const known = chainCauses(model, el, names, scope, pass) ?? givenWayCauses(model, el, names, scope, pass);
  if (known !== undefined) return known;
  return lacking.length > 0 ? `${lacking.map((n) => `\`${n}\``).join(', ')} ${lacking.length === 1 ? 'has' : 'have'} no value here that this tool can work out` : 'a referenced value is unknown';
}

/** What the reading withholds of what `name` reads, itself or through a derivation or a binding ({@link unreadHere}), as said of it. */
function variantsGive(model: Model, pass: ScalarPass, contextId: ElementId, name: string, seen = new Set<ElementId>()): string | undefined {
  const at = [contextId, ...model.ancestors(contextId).map((a) => a.id)].find((c) => pass.definitions.scope(c, 'all').has(name));
  const f = at === undefined ? undefined : model.get(pass.definitions.scope(at, 'all').get(name)!);
  if (at === undefined || f === undefined || seen.size > 24) return undefined;
  const beside = name.slice(0, name.lastIndexOf('.') + 1);
  for (const g of [f, ...[...joinedTo(model, f.id)].map((id) => model.get(id))]) {
    if (g === undefined || seen.has(g.id)) continue;
    seen.add(g.id);
    // One given by a path is no value withheld: the path's own reason says why it is not read.
    const said = g.attrs.noOne === true ? unreadHere(g) : undefined;
    if (said !== undefined) return heldBack(g) === undefined ? `has no one value here: it reads ${said}` : `is not read here: ${said}`;
    if (typeof g.attrs.value !== 'string') continue;
    for (const n of relationNamesOf(g.attrs.value)) {
      const through = variantsGive(model, pass, at, `${beside}${n}`, seen) ?? (g.ownerId === null ? undefined : variantsGive(model, pass, g.ownerId, n, seen));
      if (through !== undefined) return through;
    }
  }
  return undefined;
}

/**
 * {@link givenWayCause} for every bare name a body reads with no value, where
 * each has one (RH2's T::qa read in P: L's and M's defaults both give way to
 * T's `L == M`) — or `undefined`.
 */
function givenWayCauses(model: Model, el: ElementRecord, names: readonly string[], scope: Scope, pass: ScalarPass): string | undefined {
  if (el.ownerId == null) return undefined;
  const lacking = [...new Set(names)].filter((n) => scope(n) === undefined);
  if (lacking.length === 0 || lacking.some((n) => n.includes('.'))) return undefined;
  const causes: string[] = [];
  for (const n of lacking) {
    const f = pass.definitions.feature(el.ownerId, n);
    const cause = f ? givenWayCause(model, el.ownerId, f, n) : undefined;
    if (!cause) return undefined;
    causes.push(cause);
  }
  return causes.join('; ');
}

/**
 * One {@link chainCause} per name `scope` lacks, joined — when every name it
 * lacks is a feature chain with one — else `undefined`.
 */
function chainCauses(
  model: Model,
  el: ElementRecord,
  names: readonly string[],
  scope: Scope,
  pass: ScalarPass = newPass(model),
): string | undefined {
  const lacking = [...new Set(names)].filter((n) => scope(n) === undefined);
  // A calculation read outside its owner has its own reason, chain or not.
  const causes = lacking.map(
    (n) =>
      partedCause(el, n, pass) ??
      clashCause(model, el, n, pass) ??
      contradictionCause(model, el, n, pass) ??
      (n.includes('.') ? (renamedCause(model, el, n, pass) ?? chainCause(model, el, n, pass)) : undefined) ??
      calculationCause(model, el, n, pass) ??
      referenceSubsettingCause(model, el, n, pass),
  );
  return causes.length > 0 && causes.every((c) => c !== undefined) ? causes.join('; ') : undefined;
}

/**
 * Why a chain written outside a usage reads nothing through a feature that
 * usage redefines under a new name (H3): `q.p.x`, over `part q : Q { part pp
 * :>> p; }`, is no path of q's — p is not a member of q, pp is — so it is not
 * read through pp. A relation written in a general and read in the
 * specialiser names its own feature, and is read (`undefined` there).
 */
function renamedCause(model: Model, el: ElementRecord, chain: string, pass: ScalarPass): string | undefined {
  if (el.ownerId == null || model.get(el.id)?.ownerId !== el.ownerId) return undefined;
  const { definitions } = pass;
  const [head, ...rest] = chain.split('.');
  let feature = definitions.chain(scopesOf(el), head!)?.feature;
  let path = head!;
  for (const segment of rest) {
    if (!feature) return undefined;
    const next = definitions.byName(feature.id).get(segment);
    if (!next && definitions.sharedAliases(feature.id).has(segment)) {
      // Two features redefine it under new names ({@link DefiningEquations.sharedAliases}).
      const renamers = definitions.features(feature.id).filter((f) => definitions.aliasesOf(f).includes(segment));
      const names = renamers.map((f) => `\`${definitions.nameOf(f)}\``).join(' and ');
      return `${path}.${segment} names nothing in ${definitions.qualifiedNameOf(feature.id)}: its ${names} each redefine \`${segment}\`, so \`${segment}\` is not a member of ${definitions.nameOf(feature) ?? path}`;
    }
    const own = next ? definitions.nameOf(next) : undefined;
    if (!next || own === undefined) return undefined;
    if (own !== segment) {
      const redefined = redefinedClosure(model, next).find((g) => definitions.nameOf(g) === segment);
      if (!redefined) return undefined;
      return (
        `${path}.${segment} names nothing in ${definitions.qualifiedNameOf(feature.id)}: its \`${own}\` redefines ` +
        `${definitions.qualifiedNameOf(redefined.id)}, so \`${segment}\` is not a member of ${definitions.nameOf(feature) ?? path}`
      );
    }
    path = `${path}.${segment}`;
    feature = next;
  }
  return undefined;
}

/**
 * The names a relation reads whose value the validation surface reads NOWHERE
 * in the relation's context, although the solver lane would read one there —
 * or `[]`. `names` are the names the body reads, `[unit]` literals excluded.
 *
 * What is left of them is a value no context reads as its own: a name two
 * inherited values collide under ({@link clashOf}), a chain into a
 * calculation with a parameter ({@link callOnChain}), and — where this
 * surface finds no reading of it at all — a chain to, or an inherited, value
 * only an asserted equation defines, or a derived value.
 *
 * A value written in one context and read in another that changes what it
 * reads (`p.e`, over P's `e == capacity / power` and a `p : P { :>> capacity
 * = 1300 }`; `e` in `S :> P { :>> capacity = 320 [Wh] }`) used to be one of
 * them, read as nothing on every surface (Stage 1) — and before that as P's,
 * a false proof. It is that context's own value now, read there over its
 * names ({@link DefiningEquations.valueRef},
 * {@link DefiningEquations.definitionReadIn},
 * {@link DefiningEquations.chainDefinition}), by every surface, and by a
 * symbol of its own on the verification lane. A name left here refuses no
 * relation on its own: a verdict that does not depend on it stands
 * (`flag > 0.0 or c.load <= 1.0`), and one that does is undecided — on every
 * surface, in this surface's sentence.
 *
 * With `hidden` false, a name the context declares anew without `:>>` (the clash's `hidden`, g8) is not listed: the
 * verification lane reads it as a symbol of its own, and refuses there only the rows a general's body writes over
 * it (./obligations), each keeping its variables, so the goals that read them abstain and a contradiction the
 * context's own bodies state stays one.
 */
export function unreadValuesOf(
  model: Model,
  el: ElementRecord,
  names: readonly string[],
  memo?: DerivationMemo,
  hidden = true,
): string[] {
  const out: string[] = [];
  const pass = passFor(model, memo);
  for (const name of new Set(names)) {
    const clash = clashOf(el, name, pass);
    if (clash !== undefined && (hidden || clash.clash.hidden === undefined)) {
      out.push(name);
      continue;
    }
    if (name.includes('.')) {
      if (callOnChain(model, el, name, pass)) {
        out.push(name);
        continue;
      }
      const end = chainEnd(model, el, name, pass);
      if (end?.asserted && !end.read) {
        out.push(name);
        continue;
      }
    } else if (inheritedDefinition(model, el, name, pass)) {
      out.push(name);
      continue;
    }
    if (derivedElsewhere(model, el, name, pass)) out.push(name);
  }
  return out;
}

/**
 * The names a relation reads, where `el` reads them, that denote a `default`
 * an asserted equation sets equal to another `default` (U7): q1's L ({@link
 * undecidedPartnerOf}), or q1's p's x where that equation defines it
 * ({@link assertDefinitionIn}'s `defaults`) — or `[]`. Both give way, so
 * neither has a value, and the solver lane takes nothing from such a name: it
 * would solve it freely, as a design freedom, and judge the relation there.
 * The validation surface reads no value of either and says why; the
 * verification lane confirms nothing against it.
 */
export function undecidedPartnersRead(model: Model, el: ElementRecord, names: readonly string[], memo?: DerivationMemo): string[] {
  if (el.ownerId == null || !hasUndecidedPartners(model)) return [];
  const pass = passFor(model, memo);
  const contexts = scopesOf(el);
  const out: string[] = [];
  for (const name of new Set(names)) {
    const feature = name.includes('.')
      ? pass.definitions.chain(contexts, name)?.feature
      : contexts.map((c) => pass.definitions.byName(c).get(name)).find((f) => f !== undefined);
    if (feature !== undefined && undecidedPartnerOf(model, feature) !== undefined) {
      out.push(name);
      continue;
    }
    const den = pass.definitions.denote(el.ownerId).get(name);
    const defined = den ? assertDefinitionIn(model, den.feature, den.instance) : undefined;
    if (defined !== undefined && 'abstain' in defined && defined.abstain === 'defaults') out.push(name);
  }
  return out;
}

/**
 * The features the values {@link unreadValuesOf} named depend on, as resolved
 * where `el` reads them: for each name, the inputs of the value it denotes
 * ({@link DefiningEquations.dependencies}) in the context it is read through —
 * the usage a chain reads it through, else the relation's own context. A
 * command that reaches relations by the features they read reaches a refused
 * relation over an unread value through these: `assert constraint cap { p.e <=
 * 1.0 }` over P's `e == x * 2.0`, read through a `p : P2` that changes `x`,
 * reaches the requirement on `q.p.x` — P2's x — although its own symbol for
 * `p.e` meets nothing.
 */
export function unreadDependenciesOf(
  model: Model,
  el: ElementRecord,
  names: readonly string[],
  memo?: DerivationMemo,
): ElementId[] {
  const pass = passFor(model, memo);
  const contexts = scopesOf(el);
  const out = new Set<ElementId>();
  for (const name of new Set(names)) {
    let feature: ElementRecord | undefined;
    let reader: ElementId | undefined;
    if (name.includes('.')) {
      const end = pass.definitions.chain(contexts, name);
      feature = end?.feature;
      reader = end?.usage?.id;
    } else {
      for (const c of contexts) {
        feature = pass.definitions.byName(c).get(name);
        if (feature) {
          reader = c;
          break;
        }
      }
    }
    if (!feature || reader === undefined) continue;
    out.add(feature.id);
    for (const id of pass.definitions.dependencies(reader, feature)) out.add(id);
  }
  return [...out];
}

/**
 * The calculation WITH A PARAMETER a feature chain reads a feature of
 * (`g.r`, over `calc g { in y = 100.0; return r = y; }`), or `undefined`. Its
 * features are the values of a call — a default nothing invokes, the result
 * of one — so no surface reads them, as none reads the calculation's own
 * value ({@link isParameterisedCalculation}): the chain is an unread name,
 * never a value read off the parameter's default.
 */
function callOnChain(model: Model, el: ElementRecord, name: string, pass: ScalarPass): ElementRecord | undefined {
  const contexts = scopesOf(el);
  const segments = name.split('.');
  for (let i = 1; i < segments.length; i++) {
    const link = pass.definitions.chain(contexts, segments.slice(0, i).join('.'))?.feature;
    if (!link) return undefined;
    if (isCall(model, link)) return link;
  }
  return undefined;
}

/**
 * A DERIVED value — an attribute's value expression or a calculation's body
 * ({@link isDerivedValue}) — that a relation reads where this surface reads
 * no value for it: by a bare name of one the relation's context INHERITS
 * (`m2` in `part p : P`, over P's `attribute m2 = 10.0 - load`), or through a
 * feature chain (`p.m2`) — or `undefined`. The scope reads every such value,
 * where it is written or, in a context that changes what it reads (`:>> load
 * = 50.0` over a `default`), in that context over its names
 * ({@link DefiningEquations.valueRef}); what is left is a value the scope
 * does not map at all. A redefinition that states nothing stands for the
 * value it redefines (`attribute :>> m2;`).
 *
 * Asked of every name an unknown row reads, twice (for the row's unread names
 * and for its sentence), so it is answered once per relation and name.
 */
function derivedElsewhere(
  model: Model,
  el: ElementRecord,
  name: string,
  pass: ScalarPass,
): ElementRecord | undefined {
  // Most names are no derived value's: answered from one sweep of the model.
  if (!derivedNames(pass).has(name.slice(name.lastIndexOf('.') + 1))) return undefined;
  pass.elsewhere ??= new Map();
  const key = `${el.id} ${el.ownerId ?? ''} ${name}`;
  const hit = pass.elsewhere.get(key);
  if (hit !== undefined) return hit ?? undefined;
  const contexts = scopesOf(el);
  // The value first — a walk of the context's own features — and the scope's
  // names only for a name that is one: most names are not.
  let derived: ElementRecord | undefined;
  if (name.includes('.')) {
    const end = pass.definitions.chain(contexts, name)?.feature;
    derived = end ? derivedValueBehind(model, end) : undefined;
  } else {
    for (const c of contexts) {
      const f = pass.definitions.byName(c).get(name);
      if (!f) continue;
      const behind = derivedValueBehind(model, f);
      derived = behind && behind.ownerId !== c ? behind : undefined;
      break;
    }
  }
  // A name the scope answers through a binding is read: a chain to a
  // binding's end reads the value the binding carries there, not the derived
  // `default` its end copy redefines (GA7's `p.load`, which Q's `bind p.load =
  // L` makes L's 5 — the numeric surface took it for unread and abstained,
  // beside F on the other three).
  const read = (): boolean => {
    const a = combinedAnswer(model, el, pass)(name);
    return a?.value !== undefined && a.via !== undefined;
  };
  const answer = !derived || contexts.some((c) => idsIn(pass, c).has(name)) || read() ? undefined : derived;
  pass.elsewhere.set(key, answer ?? null);
  return answer;
}

/**
 * The derived value `f` reads: its own ({@link isDerivedValue}), or — for a
 * redefinition that states nothing — the one it redefines; `undefined` for
 * any other feature.
 */
function derivedValueBehind(model: Model, f: ElementRecord): ElementRecord | undefined {
  if (isDerivedValue(model, f)) return f;
  if (hasStatedValue(model, f)) return undefined;
  const g = redefinedClosure(model, f).find((h) => hasStatedValue(model, h));
  return g && isDerivedValue(model, g) ? g : undefined;
}

/** The effective names of the model's derived values ({@link isDerivedValue}), once per pass. */
function derivedNames(pass: ScalarPass): Set<string> {
  if (!pass.calculations) {
    pass.calculations = new Set();
    for (const el of pass.model.all()) {
      if (el.attrs.isLibrary === true) continue;
      if (el.attrs.value === undefined && el.eClass !== 'CalculationUsage') continue;
      const n = pass.definitions.nameOf(el);
      if (n && isDerivedValue(pass.model, el)) pass.calculations.add(n);
    }
  }
  return pass.calculations;
}

/** Why this surface reads no value for {@link derivedElsewhere}'s value, or `undefined`. */
function calculationCause(model: Model, el: ElementRecord, name: string, pass: ScalarPass): string | undefined {
  const call = name.includes('.') ? callOnChain(model, el, name, pass) : undefined;
  if (call) {
    return (
      `${name} has no value here: ${shortName(model, call)} is a calculation with a parameter, so its features are ` +
      'the values of a call, which this tool does not read'
    );
  }
  const derived = derivedElsewhere(model, el, name, pass);
  if (!derived || derived.ownerId == null) return undefined;
  const where = name.includes('.')
    ? 'through a feature chain that redefines what it reads'
    : `in ${nameOf(el.ownerId != null ? model.get(el.ownerId) : undefined)}, which redefines what it reads`;
  if (derived.eClass === 'CalculationUsage' && isCalculationValue(model, derived)) {
    return (
      `${name} has no value here: ${shortName(model, derived)} is a calculation of ${nameOf(model.get(derived.ownerId))}, ` +
      `and its body is read there only — not ${where}`
    );
  }
  return (
    `${name} has no value here: ${shortName(model, derived)} = ${String(derived.attrs.value).trim()} is written in ` +
    `${nameOf(model.get(derived.ownerId))}, and is read there only — not ${where}`
  );
}

/**
 * The two values a name `el` reads collides under where it is read
 * ({@link DefiningEquations.clash}) — `c.load` in `part c : C` over `part def
 * C :> A, B` — with the context the name is read in, or `undefined`. So do
 * the two a binding joins it to ({@link boundClashOf}: MI1's `q.p.load`,
 * bound to q's L over Q2's 50 and Q3's 60).
 */
function clashOf(
  el: ElementRecord,
  name: string,
  pass: ScalarPass,
): { contextId: ElementId; clash: NameClash } | undefined {
  for (const c of scopesOf(el)) {
    if (c == null) continue;
    const d = pass.definitions.denote(c).get(name);
    if (!d) continue;
    const along = pass.definitions.clashAlong(c, name);
    return along ?? boundClashOf(pass.model, c, name);
  }
  return undefined;
}

/**
 * Why a name a body reads is left unread ({@link DefiningEquations.withheldOwner}): the element it is read through owns
 * a binding whose end is a copy the saved file reads as another feature, so the page cannot say what it joins, or holds
 * two features under one name, or a redefinition the saved file does not keep as it stands, or inherits two features for one name
 * from independent general types (bind.ts unreadScopes).
 */
function partedCause(el: ElementRecord, name: string, pass: ScalarPass): string | undefined {
  const said = partedSentence(el, name, pass);
  if (said === undefined) return undefined;
  // A feature's own value that a binding joins to such a scope: the end it meets is not read, so neither is it.
  const prefix = `${name} is not read: `;
  for (const c of scopesOf(el)) {
    if (c == null || pass.definitions.withheldOwner(c, name) === undefined) continue;
    if (pass.definitions.withheldJoined(c, name)) {
      return `${prefix}it states a value, and a binding joins it to a feature of a scope the saved file may read otherwise, whose end this tool cannot follow; ${said.slice(prefix.length)}`;
    }
    break;
  }
  return said;
}

function partedSentence(el: ElementRecord, name: string, pass: ScalarPass): string | undefined {
  for (const c of scopesOf(el)) {
    const owner = c == null ? undefined : pass.definitions.withheldOwner(c, name);
    if (owner) {
      const of = pass.definitions.qualifiedNameOf(owner.id);
      const why = pass.definitions.withheldWhy(owner.id);
      if (why === 'twins') {
        return `${name} is not read: ${of} holds, or is typed by or specialises a scope that holds, two features under one name, and the saved file may read the other, so no name of ${of} is read`;
      }
      if (why === 'order') {
        return (
          `${name} is not read: ${of} is, or is typed by or specialises, a scope that inherits two features for one name from general types ` +
          `whose features do not mask one another (a renamed redefiner beside the feature it answers to, one that states a value beside one ` +
          `that states none, or two of one name that hold content of their own), and which of the two a name finds depends on the order of those types, which the saved file may list otherwise, ` +
          `so no name of ${of} is read`
        );
      }
      if (why === 'redefinition') {
        return (
          `${name} is not read: ${of} holds, or is typed by or specialises a scope that holds, a redefinition the saved file does not keep as it stands ` +
          `(its target is no feature the owner inherits or a name finds, is of another kind, or makes a cycle), so no name of ${of} is read`
        );
      }
      if (why === 'copy') {
        return (
          `${name} is not read: ${of} owns, or joins a feature of, a binding whose end is a copy standing on one of several features ` +
          `the types give the name, which the order of the text chooses between (the saved file is read the same way), so no name of ${of} is read ` +
          `until an edit removes the competing override`
        );
      }
      return (
        `${name} is not read: ${of} owns a binding whose end is a copy the saved file reads as another feature, ` +
        `so no name of ${of} is read until the file is saved and opened again`
      );
    }
  }
  return undefined;
}

/**
 * Why a dotted name `name` a body reads resolves to nothing when the usage it passes through is a reference subsetting
 * (`ref part p2 ::> p1;`, then `p2.load`): this tool does not read a `::>` as a feature of what it subsets, on every
 * surface, so the name is a limit of this tool and not a defect in the relation. The longest prefix of the name that
 * resolves decides; `undefined` where it is no reference subsetting, or the name resolves.
 */
function referenceSubsettingCause(model: Model, el: ElementRecord, name: string, pass: ScalarPass): string | undefined {
  const parts = name.split('.');
  if (parts.length < 2) return undefined;
  const contexts = scopesOf(el);
  if (pass.definitions.chain(contexts, name) !== undefined) return undefined;
  for (let k = parts.length - 1; k >= 1; k--) {
    const hit = pass.definitions.chain(contexts, parts.slice(0, k).join('.'));
    if (!hit) continue;
    const f = hit.feature;
    const target = model
      .relationshipsFrom(f.id)
      .filter((r) => r.eClass === 'ReferenceSubsetting')
      .flatMap((r) => r.target ?? [])
      .map((t) => model.get(t))
      .find((g): g is ElementRecord => g !== undefined && g.id !== f.id);
    const own = pass.definitions.nameOf(f);
    const of = target ? pass.definitions.nameOf(target) : undefined;
    if (!target || own === undefined || of === undefined) return undefined;
    // Only a name the subsetted usage has is a limit of this tool: a typo stays the generic unresolved name.
    if (pass.definitions.chain(contexts, [...parts.slice(0, k - 1), of, ...parts.slice(k)].join('.')) === undefined) return undefined;
    const home = f.ownerId != null ? pass.definitions.qualifiedNameOf(f.ownerId) : '';
    return `\`${own}\`${home ? ` in ${home}` : ''} is a reference subsetting (\`::>\`) of \`${of}\`: this tool does not read a \`::>\` as a feature of what it subsets, so \`${name}\` is not read`;
  }
  return undefined;
}

/**
 * Why the names `names` a relation of `el` reads are left unread — by a scope the page withholds ({@link partedCause}),
 * or by a reference subsetting this tool does not read as a feature of what it subsets ({@link referenceSubsettingCause})
 * — when every one is: the sentence of the cause. The SMT encoder asks it of the names it finds no symbol for, so such a
 * scope is a limit of this tool with its own sentence, not a name that resolves to nothing.
 */
export function withheldNamesCause(model: Model, el: ElementRecord, names: readonly string[]): string | undefined {
  if (names.length === 0) return undefined;
  const pass = newPass(model);
  const causes = [...new Set(names)].map((n) => partedCause(el, n, pass) ?? referenceSubsettingCause(model, el, n, pass));
  return causes.every((c) => c !== undefined) ? causes.join('; ') : undefined;
}

/** Why a name a body reads has no value because two inherited values collide under it ({@link clashOf}). */
function clashCause(model: Model, el: ElementRecord, name: string, pass: ScalarPass): string | undefined {
  const hit = clashOf(el, name, pass);
  return hit ? `${name} has no value: ${clashSentence(model, hit.contextId, hit.clash)}` : undefined;
}

/**
 * Why a name a body reads has no value because the feature it denotes states
 * one that contradicts a BINDING it redefines ({@link
 * DefiningEquations.contradiction}) — `p.load has no value: p::load = 50.0
 * contradicts P::load = 1.0, …` — or `undefined`.
 */
function contradictionCause(model: Model, el: ElementRecord, name: string, pass: ScalarPass): string | undefined {
  const contexts = scopesOf(el);
  for (const c of contexts) {
    const id = idsIn(pass, c).get(name);
    if (id === undefined) continue;
    const f = model.get(id);
    const binding = f ? pass.definitions.contradiction(f) : undefined;
    return f && binding ? `${name} has no value: ${contradictionSentence(model, f, binding)}` : undefined;
  }
  return undefined;
}

/**
 * The features of `ids` the MODEL gives no value: none stated (a value whose
 * text only the unit-aware evaluator reads counts as one), no asserted
 * equation that answers one, no binding to a derived value — or `[]`.
 *
 * What lets a verification engine tell "undecided only because it reads a name
 * this tool does not read here" ({@link unreadValuesOf}) from a relation that
 * also reads a value the model never states (`p.e <= x`, `x` declared with
 * none): the second is a defect in the model, and is never filed as a limit
 * of the tool. Asked of the feature the relation READS, not of the name: the
 * scalar scope's bare-name convenience answers `x` with another part's `x`.
 */
export function featuresWithoutValue(model: Model, ids: readonly ElementId[]): ElementId[] {
  const memo: DerivationMemo = new Map();
  return [...new Set(ids)].filter((id) => {
    const f = model.get(id);
    if (!f) return true;
    if (hasStatedValue(model, f)) return false;
    // Whether the model gives one at all, wherever read — not which: no
    // `boundPartnerSafe`, which guards a partner's value per instance.
    const d = definitionDerivation(model, id, memo) ?? boundDerivation(model, id, memo);
    return d === undefined || (d.q === undefined && d.b === undefined);
  });
}

/**
 * A scalar pass for a caller that holds a {@link DerivationMemo} — one sweep
 * of the solver lane or the gates — kept for as long as that memo lives, so
 * the scopes it reads are built once per sweep rather than once per relation.
 */
function passFor(model: Model, memo: DerivationMemo | undefined): ScalarPass {
  if (!memo) return newPass(model);
  const hit = PASSES.get(memo);
  if (hit && hit.model === model) return hit;
  const pass = { ...newPass(model), memo };
  PASSES.set(memo, pass);
  return pass;
}

const PASSES = new WeakMap<DerivationMemo, ScalarPass>();

/**
 * The feature a BARE name of a relation denotes when it is a feature its
 * context inherits, states no value, and has an asserted definition only where
 * it is declared — one this surface does not read in the relation's context,
 * which redefines what it reads (see {@link unreadValuesOf}; where it changes
 * nothing, {@link equationSiteOf} reads it) — or `undefined`.
 */
function inheritedDefinition(
  model: Model,
  el: ElementRecord,
  name: string,
  pass: ScalarPass,
): ElementRecord | undefined {
  const contexts = scopesOf(el);
  // A stated value of that name, or an equation this surface reads, answers it.
  if (contexts.some((c) => idsIn(pass, c).has(name))) return undefined;
  if (equationSiteOf(model, el, name, pass)) return undefined;
  let feature: ElementRecord | undefined;
  for (const c of contexts) {
    feature = pass.definitions.feature(c, name);
    if (feature) break;
  }
  if (!feature || feature.ownerId == null || contexts.includes(feature.ownerId) || writesStandingDefault(model, feature)) return undefined;
  return pass.definitions.of(feature.ownerId, name).length > 0 ? feature : undefined;
}

/**
 * Why this surface reads no value for an inherited feature with an asserted
 * definition elsewhere ({@link inheritedDefinition}): `e has no value here:
 * P::e is declared without one, its asserted equation in P is not read in S,
 * which redefines what it reads, and nothing specialises it`. `undefined` for
 * any other name.
 */
function inheritedCause(model: Model, el: ElementRecord, name: string, pass: ScalarPass): string | undefined {
  const feature = inheritedDefinition(model, el, name, pass);
  if (!feature || feature.ownerId == null || el.ownerId == null) return undefined;
  const specialisers = [...specialisersOf(model, feature).byContext.values()].flat();
  const clauses = [
    declaredWithout(model, feature),
    `its asserted equation in ${nameOf(model.get(feature.ownerId))} is not read in ${nameOf(model.get(el.ownerId))}, ` +
      'which redefines what it reads',
    specialisers.length === 0
      ? 'nothing specialises it'
      : `what specialises it (${specialisers.map((f) => shortName(model, f, name)).join(', ')}) is not read here`,
  ];
  return `${name} has no value here: ${listed(clauses)}`;
}

/**
 * The first clause of {@link chainCause} and {@link inheritedCause}: `P::e is
 * declared without one` — or, of a feature that writes a `default`, what that
 * default gives way to (`defaultGivesWayTo`): `T::L states \`default =
 * 2.0\`, which gives way to an asserted equation` (decision 14, before it was
 * amended), `T::L states \`default = 2.0\` and is not read: it is named by
 * \`assert constraint e : Eq\` in T, whose equation this tool does not read`
 * (an assert typed by an equation's definition), `p::load
 * states \`default = 2.0\`, which gives way to BW4::Q's \`bind p.load = L\``
 * (BW4, a model with no assert, had been told of one), or `… which is not
 * read here`. It was said to be declared without one.
 */
function declaredWithout(model: Model, feature: ElementRecord): string {
  const written = [feature, ...redefinedClosure(model, feature)].find((g) => g.attrs.value !== undefined && g.attrs.value !== null);
  if (written?.attrs.defaultValue !== true) return `${shortName(model, feature)} is declared without one`;
  const unread = unreadHere(written);
  if (unread !== undefined) return `${shortName(model, feature)} is not read here: ${unread}`;
  const shown = typeof written.attrs.valueText === 'string' ? written.attrs.valueText : String(written.attrs.value);
  const states = `${shortName(model, feature)} states \`default = ${shown}\``;
  const to = defaultGivesWayTo(model, feature);
  if (to?.to === 'typed') return `${states} and is not read: it is named by ${typedAssertText(model, to.assert)}`;
  if (to?.to === 'assert') return `${states}, which gives way to an asserted equation`;
  if (to?.to === 'binding') return `${states}, which gives way to ${to.bindingId !== undefined ? bindingText(model, to.bindingId) : 'a `bind`'}`;
  return `${states}, which is not read here`;
}

/** Why the validation surface would not read what a relation reads, as {@link readRefusalOf} names it. */
export interface ReadRefusal {
  /**
   * `offset`: an operand is a point on an offset scale used in arithmetic, or
   * its derivation does arithmetic on one; `derivation`: an operand's
   * derivation is refused for another reason ({@link refusalSentence});
   * `derived-bare-literal`: gate (e), in the body or inside an operand's value.
   */
  reason: 'offset' | 'derivation' | 'derived-bare-literal' | 'unit';
  /** The sentence this surface gives the same relation. */
  detail: string;
  /**
   * For an operand's refusal: it is a feature an asserted equation defines,
   * which this surface refuses where it BINDS it — before any verdict.
   */
  byDefinition?: boolean;
}

/** How {@link readRefusalOf} reads a relation. */
export interface ReadOptions {
  /**
   * Ask whether an operand's own derivation is refused — `false` for a
   * feature's value, which the solver lane keeps solving (default `true`).
   */
  operands?: boolean;
  /** The relation states an identity of two values (`attribute t3 = t1`). */
  identity?: boolean;
  /** The names it reads that this surface reads no value for, when the caller has them. */
  unread?: readonly string[];
  /**
   * The relation is a binding's equality read in a context: an identity, as
   * the binding's own row reads it, so gate (e) is not asked of it, even where
   * one end declares no unit (u-m2's `p.load == L`, a bound copy against a
   * derived mass). An operand's own value fault is left to that operand's row.
   */
  binding?: boolean;
  /** The body has a `[unit]` this tool does not know: its number is no bare one, and that is said elsewhere. */
  unknownUnit?: boolean;
}

const TIED = new WeakMap<DerivationMemo, ReadonlySet<ElementId>>();

/**
 * The features with no value that an asserted equation ties to an amount not written in coherent SI: `y` of `2 * y == 5 [km]`, and what
 * another equation ties to such a one. A solver has a number for it, and no statement gives that number a unit.
 */
function tiedToOtherUnits(model: Model, memo: DerivationMemo): ReadonlySet<ElementId> {
  const hit = TIED.get(memo);
  if (hit !== undefined) return hit;
  const tied = new Set<ElementId>();
  TIED.set(memo, tied);
  const { definitions } = passFor(model, memo);
  let open = model
    .all()
    .filter((el) => isAsserted(el) && el.attrs.isLibrary !== true && el.ownerId != null && typeof el.attrs.expression === 'string' && el.attrs.expression.includes('=='))
    .map((el) => {
      const text = el.attrs.expression as string;
      const ids = definitions.scope(el.ownerId!, 'all');
      const reads = [...new Set(relationNamesOf(text).map((n) => ids.get(n)).filter((id) => id !== undefined))];
      return { reads, other: writesOtherUnit(text) || reads.some((id) => { const s = storedAs(model, id, id, memo); return s !== undefined && !isCoherent(s); }) };
    });
  for (let found = true; found; ) {
    const now = open.filter((e) => e.other || e.reads.some((id) => tied.has(id)));
    open = open.filter((e) => !now.includes(e));
    found = now.length > 0;
    for (const e of now) for (const id of e.reads) if (model.get(id)?.attrs.value == null) tied.add(id);
  }
  return tied;
}

/**
 * The unit each name of a relation is written in, for {@link mixedUnitsFault}: that of the reading its number came from. A name with
 * no number, or one read otherwise (not `asked`), has the unit it would be read in.
 */
function unitsRead(
  model: Model,
  idOf: (name: string) => ElementId | undefined,
  memo: DerivationMemo,
  asked: (name: string) => boolean,
  answer: (name: string) => ScalarAnswer | undefined,
): (name: string) => Stored | undefined {
  return (name) => {
    const read = asked(name) ? answer(name) : undefined;
    if (read?.unit) return { ...read.unit, name };
    const own = storedAs(model, idOf(name), name, memo);
    if (own === undefined || !isCoherent(own)) return own;
    // A number of a quantity whose unit nothing says is in none: one the reading has, and one only a solver finds, in an equation over other units.
    const said = read?.value === undefined ? !tiedToOtherUnits(model, memo).has(idOf(name)!) : typeof read.value !== 'number' || read.unit === null;
    return said ? own : convertedNumber(own.dimension, name);
  };
}

/**
 * What the solver lane and the verification engines ask of a relation before
 * judging it, so that they refuse what this surface refuses, for the same
 * reason and in the same sentence — the refusals that are about what the
 * relation READS rather than about its own shape (which `relationRefused`
 * and the scaling gates of ./relations decide): an operand whose derivation
 * this surface refuses, an operand that is a point on an offset scale used in
 * arithmetic, and a bare number against a derived dimension ({@link
 * derivedBareLiteral}, gate (e)). In that order, the order this surface meets
 * them in: the binding of an operand first, then the unit-aware evaluator,
 * then gate (e). `operands: false` leaves out the first, for a feature's
 * value: the solver lane keeps solving a value whose derivation is refused (it
 * has always read it raw, and every relation that reads it is refused).
 *
 * A name this surface reads no value for ({@link unreadValuesOf}) is no
 * operand of any of them — it is read as nothing, and refuses no relation on
 * its own. `unread` is that list when the caller has it.
 */
export function readRefusalOf(
  model: Model,
  el: ElementRecord,
  node: ExprNode,
  nameToId: ReadonlyMap<string, ElementId>,
  markers: MarkerDimensions,
  memo: DerivationMemo,
  opts: ReadOptions = {},
): ReadRefusal | undefined {
  const { operands = true, identity = false } = opts;
  const names = namesReadIn(node).filter((n) => !markers.has(n));
  const skip = new Set(opts.unread ?? unreadValuesOf(model, el, names, memo));
  // A chain this surface reads the definition of where it ends is judged as
  // that feature's own name is ({@link valueThroughChain}).
  const contexts = scopesOf(el);
  const { definitions } = passFor(model, memo);
  const chains = new Set(names.filter((n) => n.includes('.') && definitions.chainDefinition(contexts, n) !== undefined));
  const amounts = foreignNames(model, nameToId, markers, memo);
  const foreign = foreignUnitFault(node, (n) => (skip.has(n) ? 'number' : amounts(n)));
  if (foreign !== undefined) return { reason: 'unit', detail: foreign };
  const refused = operands ? operandRefusal(model, node, nameToId, markers, memo, skip, chains) : undefined;
  if (refused) {
    return {
      reason: refused.reason === 'offset' ? 'offset' : 'derivation',
      detail: refused.detail,
      byDefinition: refused.byDefinition,
    };
  }
  // After the operands: why a name has no value at all says more than what stands beside it.
  const unitOf = unitsRead(model, (n) => nameToId.get(n), memo, () => true, combinedAnswer(model, el, passFor(model, memo)));
  const units = (of: (n: string) => Stored | undefined): string | undefined => mixedUnitsFault(node, (n) => (skip.has(n) ? undefined : of(n)));
  const mixed = opts.binding || opts.unknownUnit || markers.size > 0 ? undefined : units(unitOf);
  if (mixed !== undefined && units((n) => storedAs(model, nameToId.get(n), n, memo)) !== undefined) return { reason: 'unit', detail: mixed };
  // An IDENTITY (`attribute t2 = t1`) states that two points are one, and
  // converts across the scale as a binding does ({@link relationRefused}).
  const offset = identity ? undefined : absoluteOperandFault(model, node, nameToId, markers, memo, skip);
  if (offset) return { reason: 'offset', detail: describeReason('offset', offset) };
  const bare = opts.binding
    ? undefined
    : derivedBareLiteral(model, node, relationVarsOf(node, nameToId), nameToId, markers, memo, skip, chains);
  if (bare) return { reason: 'derived-bare-literal', detail: bare };
  // Of a value computed from quantities the sentence above says more.
  return mixed === undefined ? undefined : { reason: 'unit', detail: mixed };
}

/**
 * `"x70" cannot be derived: its defining equations nest more than 64 deep` for
 * each name a body lacks because its definitions nest past the cap — the
 * sentence the unit-aware path refuses the same chain with — or `undefined`
 * when no name is lacking for that reason.
 */
function tooDeep(node: ExprNode, scope: Scope, answer: (name: string) => ScalarAnswer | undefined): string | undefined {
  const deep = [...new Set(referencedNames(node))].filter((n) => scope(n) === undefined && answer(n)?.deep);
  return deep.length > 0 ? deep.map((n) => `"${n}" cannot be derived: ${describeReason('depth')}`).join('; ') : undefined;
}

/**
 * The first asserted relation `ownerId` owns that reads `name` without
 * defining it — the assert the A.2 sentence names beside a name with no value
 * — or `undefined`: no asserted relation of the scope reads the name, or one
 * defines it (`name == …`, {@link definingEquationFor}). Only a relation the
 * scope OWNS is named: an assert in an enclosing scope is not a statement about
 * this one, and naming it would make the sentence a false attribution.
 */
function assertedReaderOf(model: Model, ownerId: ElementId, name: string): ElementRecord | undefined {
  if (definingEquationFor(model, ownerId, name) !== undefined) return undefined;
  return model
    .children(ownerId)
    .find(
      (c) =>
        isAsserted(c) &&
        typeof c.attrs.expression === 'string' &&
        relationNamesOf(c.attrs.expression).some((n) => n.split('.').includes(name)),
    );
}

/**
 * The A.2 sentence naming the asserted relation `reader` that reads `name`
 * without defining it — what the row says instead of "no asserted equation"
 * (`U2A::ohm` beside `I`, `W7C2::ax` beside `x`).
 */
function assertedReaderSentence(model: Model, reader: ElementRecord, name: string): string {
  return (
    `the asserted \`${String(reader.attrs.expression)}\` (${model.qualifiedName(reader.id)}) reads it, ` +
    'but this tool reads an asserted equation as a definition only of a name that stands alone ' +
    `on one side (\`${name} == …\`)`
  );
}

/**
 * `coordination.areaUnderWatchFraction has no value:
 * MemberCoordinationSoftware::areaUnderWatchFraction is declared without one
 * and nothing specialises it` — the chain resolved through each feature's
 * declared type, as the scope walks it, to the feature it ends at; or
 * `undefined` when the chain does not resolve or ends at a feature that states
 * a value (a value that could not be evaluated is another fault).
 *
 * What it adds, as applies: an equation of the defining shape beside the
 * feature that is not asserted (it checks, it does not define); an asserted
 * one, and the features that specialise it, which a chain does not read — it
 * reads the feature its subject's type declares.
 */
function chainCause(model: Model, el: ElementRecord, chain: string, pass: ScalarPass = newPass(model)): string | undefined {
  const end = chainEnd(model, el, chain, pass);
  if (!end) return undefined;
  const { feature, name, sites, asserted, read } = end;
  // A feature a binding past a cap holds: its value is there, and unread —
  // never `declared without one` (XO2's R::L, which states `default = 1.0`).
  const cap = pastCapOf(model, feature.id);
  if (cap !== undefined) return `${chain} has no value: ${heldPastCapSentence(shortName(model, feature), cap)}`;
  const checked = !asserted && sites.some((c) => hasUnassertedEquation(model, c, name));
  // An asserted relation of the scope that reads the chain's name but does
  // not define it is named, whole, instead of the "no asserted equation"
  // clause: the assert is right there, and it is not a definition (A.2, W7).
  const reader = checked && el.ownerId != null ? assertedReaderOf(model, el.ownerId, name) : undefined;
  if (reader) return `${chain} has no value: ${assertedReaderSentence(model, reader, name)}`;
  const specialisers = [...specialisersOf(model, feature).byContext.values()].flat();
  const clauses = [
    declaredWithout(model, feature),
    ...(checked ? ['has no asserted equation'] : []),
    ...(asserted
      ? [
          read
            ? 'its asserted equation, read through the chain, gives it none'
            : 'its asserted equation is not read through a feature chain that redefines what it reads',
        ]
      : []),
    specialisers.length === 0
      ? 'nothing specialises it'
      : `what specialises it (${specialisers.map((f) => shortName(model, f, name)).join(', ')}) is not read through a feature chain`,
  ];
  return `${chain} has no value: ${listed(clauses)}`;
}

/**
 * The feature a chain ends at when it resolves, through each feature's
 * declared type, to one declared without a value — the contexts an equation
 * beside it may be written in, whether an asserted one is, and whether the
 * chain reads that definition ({@link DefiningEquations.chainDefinition}) — or
 * `undefined`.
 */
function chainEnd(
  model: Model,
  el: ElementRecord,
  chain: string,
  pass: ScalarPass,
): { feature: ElementRecord; name: string; sites: ElementId[]; asserted: boolean; read: boolean } | undefined {
  if (!chain.includes('.')) return undefined;
  const contexts = scopesOf(el);
  const end = pass.definitions.chain(contexts, chain);
  const feature = end?.feature;
  const name = feature ? pass.definitions.nameOf(feature) : undefined;
  if (!end || !feature || !name || hasValue(model, feature)) return undefined;
  const sites = [...new Set([end.via, feature.ownerId].filter((c): c is ElementId => c != null))];
  const asserted = !writesStandingDefault(model, feature) && sites.some((c) => pass.definitions.of(c, name).length > 0);
  const read = asserted && pass.definitions.chainDefinition(contexts, chain) !== undefined;
  return { feature, name, sites, asserted, read };
}

/** `a and b`, `a, b, and c`. */
function listed(items: string[]): string {
  if (items.length <= 2) return items.join(' and ');
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

/**
 * Is `name` the defined side of an equation among the constraints `ownerId`
 * owns that is NOT asserted — a `require`d, assumed or plain `x == <expr>`?
 * That is a check of a value given elsewhere, not a definition (see
 * {@link isAsserted}); a message that says the feature has no value names it,
 * so an author who meant the equation as the definition sees why it is not one.
 */
function hasUnassertedEquation(model: Model, ownerId: ElementId, name: string): boolean {
  return model
    .children(ownerId)
    .some(
      (c) =>
        (c.eClass === 'ConstraintUsage' || c.eClass === 'RequirementUsage') &&
        !isAsserted(c) &&
        definedSide(model, c, name) !== undefined,
    );
}

/**
 * The unit-aware evaluator's definitive verdict as a {@link Judgement}, or
 * the detailed inconclusive result for the caller to classify.
 */
function unitAwareVerdict(
  model: Model,
  el: ElementRecord,
  expr: string,
  opts: ConstraintQuantityOptions,
  withSides = false,
): Judgement | ConstraintQuantityResult {
  const ua = evaluateConstraintQuantityDetailed(model, el, opts);
  const sides: Pick<Judgement, 'sides'> =
    withSides && ua.lhsSI !== undefined && ua.rhsSI !== undefined && ua.dimension !== undefined
      ? { sides: { lhsSI: ua.lhsSI, rhsSI: ua.rhsSI, ...(ua.exactSides === undefined ? {} : { exactSides: ua.exactSides }), dimension: dimToString(ua.dimension) } }
      : {};
  if (ua.verdict === 'satisfied') return { result: 'satisfied', message: 'Constraint satisfied', gap: false, ...sides };
  if (ua.verdict === 'violated') {
    const requote = (put: (name: string) => Quantity | undefined): 'satisfied' | 'violated' | 'unknown' =>
      evaluateConstraintQuantityDetailed(model, el, { ...opts, bind: (name) => put(name) ?? opts.bind?.(name) }).verdict;
    const quote = (name: string): Quantity | undefined => quantityOf(model, el, name, opts);
    return { result: 'violated', message: `Constraint violated: ${expr}`, gap: false, ...sides, requote, quote };
  }
  return ua;
}

/**
 * Why a feature a relation reads by its bare name has no value read for it,
 * where a binding past a cap holds it ({@link boundSourceIn}'s `past-cap`):
 * `Y is not read in CAP: a binding of this model is read deeper than 48
 * usages`, in the sentence a per-instance read gives — or `undefined`.
 */
function pastCapCause(model: Model, feature: ElementRecord, pass: ScalarPass): string | undefined {
  if (!hasUserBindings(model)) return undefined;
  const symbol = pass.definitions.instanceNameOf(feature.id);
  const sep = symbol.lastIndexOf('::');
  if (sep < 0) return undefined;
  let src: BoundSource | undefined;
  try {
    src = boundSourceIn(model, symbol);
  } catch {
    // The generic sentence stands: a failed lookup is no cause to name.
    return undefined;
  }
  if (!src || !('abstain' in src) || src.abstain !== 'past-cap') return undefined;
  return `${symbol.slice(sep + 2)} is not read in ${symbol.slice(0, sep)}: ${src.sentence}`;
}

/* ─────────────── A target read through the features that specialise its measure ─────────────── */

/** A measure a body names, as the constraint's own context declares it. */
interface Measure {
  name: string;
  feature: ElementRecord;
}

/** Every feature that specialises one measure, transitively, grouped by context. */
interface Specialisers {
  byContext: Map<ElementId | null, ElementRecord[]>;
  /** Specialiser id → the features it directly subsets or redefines (within the walk). */
  parents: Map<ElementId, Set<ElementId>>;
}

/**
 * Read an unknown constraint through the features that specialise the
 * measures it names, once per context, and say on `check` why its own answer
 * is unknown. See {@link SpecialisationInstance} for the shape this serves.
 *
 * A measure is a bare name the body reads that denotes a VALUELESS feature of
 * the constraint's owner, with no value the scope can find for it (a defining
 * equation beside it already answers it). Its specialisers are the features
 * that subset or redefine it, transitively (`PA::m :>> LA::m :> Common::m`),
 * each in the context — the namespace — it is written in. Per context:
 *  - one chain of specialisers (`b :> a :> Common::m`, both in `LA`) gives
 *    the deepest that states a value or has a defining equation;
 *  - two that are not on one chain (`PA::m` and `PA::n`, both `:> Common::m`)
 *    are not one estimate, and the context's instance is unknown, naming both;
 *  - a context that specialises some of the body's measures but not all is
 *    unknown, naming what it lacks, rather than half-read.
 * A name that already has a value where the constraint is written is read as
 * that value — unless the context specialises it with a value of its own (a
 * usage redefining its definition's default), which is then the one that
 * counts there.
 */
function readThroughSpecialisers(
  model: Model,
  el: ElementRecord,
  expr: string,
  check: ConstraintCheck,
  pass: ScalarPass,
  groups: readonly InstanceGroup[] = [],
): void {
  if (el.ownerId == null) return;
  const names = bareNamesIn(expr);
  if (names.length === 0) return;
  const scope = combinedScope(model, el, pass);
  const owned = effectiveFeatures(model, el.ownerId);
  const missing: Measure[] = [];
  const valued: Measure[] = [];
  for (const name of names) {
    if (scope(name) === undefined) {
      const feature = owned.find((f) => pass.definitions.nameOf(f) === name && !hasValue(model, f));
      if (feature) missing.push({ name, feature });
    } else {
      const feature = owned.find((f) => pass.definitions.nameOf(f) === name && hasValue(model, f));
      if (feature) valued.push({ name, feature });
    }
  }
  if (missing.length === 0) return;

  // Contexts in the order the walk met them, from the measures with no value
  // only: a context that merely overrides a valued name has nothing to answer.
  // A context that SPECIALISES the constraint's owner (`part light : D`)
  // reads the constraint whole, every name in its own scope
  // ({@link readInContexts}); here are the others — the namespaces a layered
  // brief states its estimates in.
  const specialising = new Set(
    pass.definitions.specialisersOf(el.ownerId).map((x) => x.id),
  );
  // A measure the owner has from its general is one of its siblings' as well: what they say of it is of them, not of the owner.
  const walks = new Map<string, Specialisers>();
  const besides = new Set<string>();
  for (const m of [...missing, ...valued]) {
    const walk = specialisersOf(model, m.feature);
    if (m.feature.ownerId !== el.ownerId) {
      for (const ctx of [...walk.byContext.keys()]) {
        if (ctx !== null && specialising.has(ctx)) continue;
        besides.add(m.name);
        walk.byContext.delete(ctx);
      }
    }
    walks.set(m.name, walk);
  }
  // Nor one an expanded group reads as its own instance (RB5's q1 `bind p.x = K` makes q1's p, the
  // instance Q's p group files a row for): a second row of that name, on the same element.
  const standing = new Set(groups.filter((g) => g.expanded).flatMap((g) => [...(g.standsFor?.values() ?? [])]));
  const contexts: (ElementId | null)[] = [];
  for (const m of missing) {
    for (const ctx of walks.get(m.name)!.byContext.keys()) {
      if (!contexts.includes(ctx) && !(ctx != null && (specialising.has(ctx) || standing.has(ctx)))) contexts.push(ctx);
    }
  }

  // The constraint's own message says WHY it is unknown, and where it was read
  // instead. A measure whose only equation beside it is `require`d (or plain)
  // says it has no asserted one: that is the equation an author reads as the
  // definition, and only an assert is one. Beside an asserted equation that
  // yields no value (its inputs have none) the clause would be false.
  const target = targetName(model, el);
  const answer = combinedAnswer(model, el, pass);
  const why = missing.map((m) => {
    const walk = walks.get(m.name)!;
    const checked =
      definingEquationFor(model, el.ownerId!, m.name) === undefined &&
      hasUnassertedEquation(model, el.ownerId!, m.name);
    // An asserted relation of this scope that reads the name but does not
    // define it is named, whole, in place of the "no asserted equation"
    // clause: only a bare `name == …` defines (A.2, W7).
    const reader = checked ? assertedReaderOf(model, el.ownerId!, m.name) : undefined;
    if (walk.byContext.size === 0) {
      // A reading that abstained says why in its own sentence: a `default` an
      // asserted equation sets equal to another `default` gives way with it
      // (U7, Q4L's `L == K`), where "no value anywhere" was false of both.
      const abstained = answer(m.name)?.abstention;
      if (abstained) return abstained.sentence;
      // A `default` an asserted equation gives way to, which that equation
      // gives no value here — the local twin of the U7 sentence (Q4L's `L ==
      // K` over two defaults, RH2's T's `L == M` under P's `M default = L *
      // 2.0`): it has a value written, and "no value anywhere" was false.
      const givenWay = givenWayCause(model, el.ownerId!, m.feature, m.name);
      if (givenWay) return givenWay;
      // A feature this context inherits with its definition where it is
      // declared: that equation is not read here, and saying "no value
      // anywhere" of a feature an equation defines was false.
      const inherited = inheritedCause(model, el, m.name, pass);
      if (inherited) return inherited;
      // A feature with a value a binding past a cap holds (CAP1's Y and its
      // `default = 1.0`): the cap is why, not a value it lacks — told to set
      // one, an agent would set the wrong thing.
      const capped = pastCapCause(model, m.feature, pass);
      if (capped) return capped;
      if (reader) return `${m.name} has no value ${besides.has(m.name) ? 'here' : 'anywhere'}: ${assertedReaderSentence(model, reader, m.name)}`;
      if (besides.has(m.name)) return `${m.name} has no value here${checked ? ' and no asserted equation' : ''}`;
      return checked
        ? `${m.name} has no value anywhere, no asserted equation, and nothing specialises it`
        : `${m.name} has no value anywhere and nothing specialises it`;
    }
    const shown: string[] = [];
    for (const cands of walk.byContext.values()) {
      const pick = chooseSpecialiser(model, cands, walk);
      for (const f of 'ambiguous' in pick ? pick.ambiguous : [pick.feature]) shown.push(shortName(model, f, m.name));
    }
    if (reader) {
      return `${m.name} has no value here: ${assertedReaderSentence(model, reader, m.name)}; evaluated per specialisation: ${shown.join(', ')}`;
    }
    const here = checked ? 'has no value here and no asserted equation' : 'has no value here';
    return `${m.name} ${here}; evaluated per specialisation: ${shown.join(', ')}`;
  });
  // A feature chain the body also lacks keeps its own cause beside them.
  why.push(...chainCausesIn(model, el, expr, scope, pass));
  check.message = `Could not evaluate: ${why.join('; ')}`;
  if (contexts.length === 0) return;

  const instances: SpecialisationInstance[] = [];
  for (const ctx of contexts) {
    const contextName = ctx != null ? nameOf(model.get(ctx)) : '(top level)';
    const bindings = new Map<string, Bound>();
    const shown: SpecialisationBinding[] = [];
    let anchor: ElementRecord | undefined;
    let reason: string | undefined;

    for (const m of missing) {
      const cands = walks.get(m.name)!.byContext.get(ctx);
      if (!cands) {
        reason ??= `${contextName} does not specialise ${m.name}`;
        continue;
      }
      const pick = chooseSpecialiser(model, cands, walks.get(m.name)!);
      anchor ??= 'ambiguous' in pick ? pick.ambiguous[0] : pick.feature;
      if ('ambiguous' in pick) {
        reason ??=
          `${pick.ambiguous.length} features in ${contextName} specialise ${m.name} ` +
          `(${pick.ambiguous.map((f) => shortName(model, f, m.name)).join(', ')}); no one of them is the estimate`;
        continue;
      }
      const read = readSpecialiser(model, pick.feature, m.name, pass);
      const binding: SpecialisationBinding = {
        name: m.name,
        featureId: pick.feature.id,
        qualifiedName: model.qualifiedName(pick.feature.id),
      };
      if ('bound' in read) {
        Object.assign(binding, displayOf(read.bound));
        bindings.set(m.name, read.bound);
      } else {
        reason ??= read.reason;
      }
      shown.push(binding);
    }

    // A valued name the context overrides with a value of its own reads as that.
    for (const m of valued) {
      const cands = walks.get(m.name)!.byContext.get(ctx);
      if (!cands) continue;
      const pick = chooseSpecialiser(model, cands, walks.get(m.name)!);
      if ('ambiguous' in pick) {
        reason ??=
          `${pick.ambiguous.length} features in ${contextName} specialise ${m.name} ` +
          `(${pick.ambiguous.map((f) => shortName(model, f, m.name)).join(', ')}); no one of them is the estimate`;
        continue;
      }
      const read = readSpecialiser(model, pick.feature, m.name, pass);
      if ('bound' in read) bindings.set(m.name, read.bound);
      else if (read.refused) reason ??= read.reason;
    }

    if (!anchor) continue; // unreachable: the context came from a measure's walk
    const judged: Judgement = reason
      ? { result: 'unknown', message: reason, gap: false }
      : judgeConstraint(model, el, expr, pass, bindings);
    const value = shown.find((b) => b.featureId === anchor!.id)?.value;
    const instance: SpecialisationInstance = {
      contextId: ctx ?? anchor.id,
      context: contextName,
      featureId: anchor.id,
      qualifiedName: model.qualifiedName(anchor.id),
      bindings: shown,
      result: judged.result,
      message: instanceMessage(model, judged, shown, contextName, target, expr),
    };
    if (value !== undefined) instance.value = value;
    instances.push(instance);
  }
  if (instances.length > 0) check.instances = instances;
}

/**
 * {@link standingDefaultSentence} of the relation `reading`, contained: the sentence is wording, so a failure of it
 * never costs the row it is for (A.2.9).
 */
function standingFor(model: Model, reading: ElementRecord): string | undefined {
  try {
    return standingDefaultSentence(model, reading);
  } catch {
    return undefined;
  }
}

/** The place at which `x`, a satisfaction that is put there to ask at each ({@link ./asked-of}), asks: `f::b2` for `f.b2`. */
const placeAskedAt = (x: ElementRecord): string | undefined =>
  (x.attrs.ofEvery === true || x.attrs.isAtPlace === true) && typeof x.attrs.sourceChain === 'string' ? namesIn(x.attrs.sourceChain)[0]?.replaceAll('.', '::') : undefined;

/** An element's path from the package that holds it, effective names (`q2::p` for q2's `part :>> p`). */
function instancePathOf(model: Model, el: ElementRecord): string {
  const parts: string[] = [];
  for (let cur: ElementRecord | undefined = el; cur && cur.eClass !== 'Package' && cur.eClass !== 'LibraryPackage'; cur = cur.ownerId != null ? model.get(cur.ownerId) : undefined) {
    parts.unshift(effectiveNameOf(model, cur) ?? nameOf(cur));
  }
  return parts.join('::');
}

/**
 * The finding an instance reports, worded for the specialiser it is anchored
 * at. A context that reads the body otherwise through a binding alone — no
 * name of it another feature there, none read there as its own — has no
 * specialiser to name: each name the body reads is shown as the context reads
 * it (`q2::load = 50`), through `scope`, so the finding never opens on nothing.
 */
function instanceMessage(
  model: Model,
  judged: Judgement,
  shown: SpecialisationBinding[],
  contextName: string,
  target: string,
  expr: string,
  scope?: Scope,
): string {
  // The paths in the sentence are quoted as the roll-up's are (PI-11): a segment holding ` in ` or `@`.
  if (judged.result !== 'unknown') {
    // A value read in a context is named by the context it is read in.
    const label = (b: SpecialisationBinding): string =>
      quotePath(
        b.instance !== undefined
          ? `${b.instance}::${b.name}`
          : b.qualifiedName === effectiveQualifiedName(model, b.featureId)
            ? shortName(model, model.get(b.featureId), b.name)
            : b.qualifiedName.split('::').slice(-2).join('::'),
      );
    const shownValue = (v: unknown): string =>
      typeof v === 'number'
        ? String(Number(v.toPrecision(6)))
        : typeof v === 'boolean' || typeof v === 'string'
          ? String(v)
          : '?';
    const values =
      shown.length > 0 || !scope
        ? shown.map((b) => `${label(b)} = ${b.value ?? '?'}${b.unit ? ` [${b.unit}]` : ''}`).join(', ')
        : namesIn(expr)
            .map((n) => `${quotePath(contextName)}::${n} = ${shownValue(scope(n))}`)
            .join(', ');
    return `${values} ${judged.result === 'violated' ? 'misses' : 'meets'} ${target} (${expr})`;
  }
  const why = judged.message.replace(/^Could not evaluate: /, '');
  return `${target} (${expr}) could not be evaluated for ${quotePath(contextName)}: ${why}`;
}

/**
 * Every feature that subsets or redefines `measure`, transitively, grouped by
 * the namespace it is written in. `source` is the specialiser on both
 * relationships; a cycle (`a :> b`, `b :> a`) is walked once; library
 * features are never a user's estimate, nor is one that only the reading of
 * the model has ({@link writtenModel}).
 */
function specialisersOf(model: Model, measure: ElementRecord): Specialisers {
  const byContext = new Map<ElementId | null, ElementRecord[]>();
  const parents = new Map<ElementId, Set<ElementId>>();
  const queue: ElementId[] = [measure.id];
  const written = writtenModel(model);
  while (queue.length > 0) {
    const general = queue.shift()!;
    // In the order of the text, as a terminal lists them: a subsetting made in the app is held after every one the model had.
    for (const r of model.edgesInTextOrder(model.relationshipsTo(general))) {
      if (r.eClass !== 'Subsetting' && r.eClass !== 'Redefinition') continue;
      for (const s of r.source ?? []) {
        const specific = model.get(s);
        if (!specific || specific.attrs.isLibrary === true || written.get(s) === undefined) continue;
        const seen = parents.get(s);
        if (seen) {
          seen.add(general);
          continue;
        }
        if (s === measure.id) continue;
        parents.set(s, new Set([general]));
        const list = byContext.get(specific.ownerId);
        if (list) list.push(specific);
        else byContext.set(specific.ownerId, [specific]);
        queue.push(s);
      }
    }
  }
  return { byContext, parents };
}

/**
 * The specialiser that stands for a measure in one context: of a chain, the
 * deepest that states a value or has a defining equation (else the deepest,
 * which then reads as "no value"); of two that are not on one chain, neither.
 */
function chooseSpecialiser(
  model: Model,
  candidates: ElementRecord[],
  walk: Specialisers,
): { feature: ElementRecord } | { ambiguous: ElementRecord[] } {
  if (candidates.length === 1) return { feature: candidates[0]! };
  // Ordered by the specialisation relation itself, not by distance from the
  // measure: `a :> Common::m, b` beside `b :> Common::m` puts both one step
  // from it, and a distance sort then left them in declaration order — the
  // verdict flipped when the two lines were swapped. A feature's rank is how
  // many of the others it specialises; on one chain the ranks are distinct.
  const rank = new Map(
    candidates.map((f) => [f.id, candidates.filter((g) => g !== f && specialises(f.id, g.id, walk.parents)).length]),
  );
  const sorted = [...candidates].sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  for (let i = 1; i < sorted.length; i++) {
    if (!specialises(sorted[i]!.id, sorted[i - 1]!.id, walk.parents)) return { ambiguous: sorted };
  }
  const defined = sorted.filter((f) => hasValue(model, f) || hasDefiningEquation(model, f));
  return { feature: defined[defined.length - 1] ?? sorted[sorted.length - 1]! };
}

/** Does `specific` reach `general` over the walk's parent links? */
function specialises(specific: ElementId, general: ElementId, parents: Map<ElementId, Set<ElementId>>): boolean {
  const seen = new Set<ElementId>();
  const stack = [specific];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (id === general) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const p of parents.get(id) ?? []) stack.push(p);
  }
  return false;
}

/**
 * A specialiser's value, as both pipelines read it: the scalar value its own
 * context gives it (a literal, an expression, or the equation beside it —
 * CV-17), and the same value as a quantity: a value's derivation, or the
 * equation's defining side read by the unit-aware evaluator. A derivation it
 * refuses (a dimension that disagrees with the declared type, an offset
 * scale) is refused here too, and a dimensioned feature with no quantity is
 * not compared — neither is ever read as a raw magnitude.
 *
 * `local` reads a feature fixed by an asserted equation in a constraint's own
 * context ({@link equationBindings}) by the same rules: the equation is the one
 * the scalar scope reads there, and the messages name the feature as the body
 * does, as they name a value-expression feature in that context.
 * `valueless` marks the one outcome that is not a reason to refuse: there is
 * no value to read at all. `instance` is the instance the name is read at,
 * where the caller knows it ({@link readInstanceOf}).
 */
function readSpecialiser(
  model: Model,
  feature: ElementRecord,
  measure: string,
  pass: ScalarPass,
  local?: EquationSite,
  instance?: string,
): { bound: Bound } | { reason: string; refused: boolean; valueless: boolean } {
  const name = local ? measure : shortName(model, feature, measure);
  // A feature fixed by an equation beside it states no value to derive: its
  // quantity is the equation's defining side, read by the unit-aware evaluator
  // — of several, the one the shared rule picks, as the scalar scope does.
  const context =
    local?.contextId ?? (!hasValue(model, feature) && pass.definitions.nameOf(feature) ? feature.ownerId : undefined);
  const byEquation = context != null ? definitionDerivation(model, feature.id, pass.memo, context, local?.site) : undefined;
  const d = byEquation ?? dimensionClaimDetail(model, feature.id, pass.memo);
  // A loop has no value on either path (the scalar scope's guard answers
  // nothing too), so it is refused here, naming the loop, rather than read
  // as a feature that merely has no value; definitions nested past the cap
  // are refused on both paths alike (`depth` is a refusal). A mismatch is the
  // feature's own only when its claim says so, and offset arithmetic only
  // when no sentence came up with it: one met further down a chain is an
  // input's, and the sentence composed there names it. The sentence is the
  // one the solver lane refuses the same operand with (`refusalSentence`).
  const refusal = refusalSentence(d, name, true);
  if (refusal) return { reason: refusal, refused: true, valueless: false };
  // An equation beside it, where a binding joins it to a value written with
  // `=` the equation does not give it (`definedAgainstBoundIn`): it is not
  // read — at the instance the name is read at (`instance`: q's p for `q.p.x`,
  // where P's `x == 3.0` is written), else at its context's own.
  const own = pass.definitions.nameOf(feature);
  const where = local?.contextId ?? feature.ownerId;
  if (own !== undefined && where != null && !hasValue(model, feature)) {
    const at = instance ?? pass.definitions.instanceNameOf(where);
    let against: string | undefined;
    try {
      against = readsStated(pass.stated, at, own) ? undefined : definedAgainstBoundAt(model, feature, at, own)?.sentence;
    } catch (e) {
      against = failedReadingSentence(own, at, e);
    }
    if (against !== undefined) return { reason: against, refused: true, valueless: false };
  }
  // A value with a bare number against a derived dimension inside it — gate
  // (e) where the value is written — has no magnitude any surface reads.
  const inner = valueFaultOf(model, feature.id, pass.memo);
  if (inner) return { reason: `"${name}" cannot be derived: ${inner}`, refused: true, valueless: false };
  const scalar = local
    ? (valueDefinedByEquation(model, local.contextId, pass.definitions.nameOf(feature) ?? measure, pass) ?? NO_ANSWER)
    : featureAnswer(model, feature.id, pass);
  // The scalar path honours the same cap: a chain the unit-aware evaluator
  // could not read (a scalar-only link) is not read on past it there either.
  if (scalar.deep) {
    return { reason: `"${name}" cannot be derived: ${describeReason('depth')}`, refused: true, valueless: false };
  }
  const value = scalar.value;
  if (value === undefined || value === null) {
    // Only an ASSERTED equation defines (see `isAsserted`), so that is what
    // the message says is missing: "no defining equation", beside a
    // `require`d `x == …`, read as if the tool had not seen the equation. An
    // asserted relation this feature's scope owns that READS the name is
    // named instead, whole: it is there, and it is not a definition (A.2,
    // W7).
    const reader =
      !hasValue(model, feature) && byEquation === undefined && feature.ownerId != null
        ? assertedReaderOf(model, feature.ownerId, own ?? measure)
        : undefined;
    return {
      reason: reader
        ? `${name} has no value: ${assertedReaderSentence(model, reader, own ?? measure)}`
        : hasValue(model, feature) || byEquation !== undefined
          ? `${name} has no value that could be evaluated`
          : `${name} has no value and no asserted equation`,
      refused: false,
      valueless: true,
    };
  }
  // Without a quantity the scalar stands in for one only when it IS one: a
  // dimensionless number. Labelling the unit-blind scalar of a dimensioned
  // derivation with its kind read `640 [Wh] / 650 [W]` as 0.98 s, a confident
  // miss of `>= 45.0 [min]` by a value of 59 min; and bound as a bare scalar
  // it still missed `>= 45.0`. A dimensioned feature whose value could not be
  // read as a quantity is not compared at all.
  let quantity = d.q;
  if (!quantity && typeof value === 'number') {
    const kind = quantityKindOf(model, feature.id);
    if (kind.dimension && !dimEqual(kind.dimension, DIMENSIONLESS)) {
      const why = d.reason ? `: ${d.message ?? describeReason(d.reason, d.detail)}` : '';
      return {
        reason:
          `${name} (${kind.name ?? dimToString(kind.dimension)}) has no value that could be read as a ` +
          `quantity${why}, and its raw number is not compared`,
        refused: false,
        valueless: false,
      };
    }
    quantity = { magnitude: value, dimension: DIMENSIONLESS, ...(scalar.exact ? { exact: scalar.exact } : {}) };
  }
  return {
    bound: {
      featureId: feature.id,
      value,
      ...(scalar.exact ? { exact: scalar.exact } : {}),
      ...(quantity ? { quantity } : {}),
      ...(byEquation?.q ? { derivation: byEquation } : {}),
    },
  };
}

function hasValue(model: Model, f: ElementRecord): boolean {
  return hasStatedValue(model, f);
}

function hasDefiningEquation(model: Model, f: ElementRecord): boolean {
  const name = effectiveNameOf(model, f);
  return f.ownerId != null && !!name && definingEquationFor(model, f.ownerId, name) !== undefined;
}

/**
 * Why `feature`, read under `name` in `ownerId`, has no value though it writes
 * a `default`: an asserted equation that may define it — written in `ownerId`,
 * or where it or a feature it redefines is declared — makes a default an
 * assertion may replace give way, and gives it no value of its own there;
 * none may since decision 14 was amended ({@link replaceableDefaults}), so
 * that sentence is never said of an untyped one. So for an assert typed by an
 * equation's definition, which may define the feature, whether it writes a
 * default or none ({@link typedAssertHolding}): the model states it, and this
 * tool does not read how. `undefined` where neither holds.
 */
function givenWayCause(model: Model, ownerId: ElementId, feature: ElementRecord, name: string): string | undefined {
  const chain = [feature, ...redefinedClosure(model, feature)];
  const written = chain.find((g) => g.attrs.value !== undefined && g.attrs.value !== null);
  if (written === undefined) {
    const typed = typedAssertHolding(model, feature);
    return typed ? `${name} has no value this tool reads: it is named by ${typedAssertText(model, typed)}` : undefined;
  }
  if (written.attrs.defaultValue !== true) return undefined;
  // Only a default an assertion may replace gives way to one (`replaceableDefaults`: none since decision 14 was
  // amended); one a binding made give way says so in the binding's own sentence.
  const sites = replaceableDefaults(model).has(written.id) ? [ownerId, ...chain.map((g) => g.ownerId).filter((o): o is ElementId => o != null)] : [];
  for (const site of new Set(sites)) {
    const eq = definingEquationFor(model, site, name);
    if (!eq) continue;
    const shown = typeof written.attrs.valueText === 'string' ? written.attrs.valueText : String(written.attrs.value);
    return (
      `${name} has no value: its \`default = ${shown}\` gives way to ${effectiveQualifiedName(model, site)}'s asserted ` +
      `\`${equationText(eq).trim()}\` (an asserted equation overrides a default), and that ` +
      'equation gives it none here'
    );
  }
  const typed = typedAssertHolding(model, feature);
  if (typed) {
    const shown = typeof written.attrs.valueText === 'string' ? written.attrs.valueText : String(written.attrs.value);
    return `${name} is not read: its \`default = ${shown}\` is named by ${typedAssertText(model, typed)}`;
  }
  return undefined;
}

/** An assert whose body is written elsewhere, holds an equation and is not read, as the reason the feature it names has no value. */
function typedAssertText(model: Model, a: ElementRecord): string {
  const type = generalizationsOf(model, a.id).find((t) => t.attrs.isLibrary !== true && typeof t.attrs.expression === 'string');
  const spelled = `assert constraint ${effectiveNameOf(model, a) ?? ''}${type ? ` : ${effectiveNameOf(model, type) ?? ''}` : ''}`.replace('  ', ' ');
  const where = a.ownerId != null ? ` in ${effectiveQualifiedName(model, a.ownerId)}` : '';
  return `\`${spelled}\`${where}, whose equation this tool does not read`;
}

/** The bare (undotted) names a body reads, once each, in source order. */
function bareNamesIn(expr: string): string[] {
  return namesIn(expr).filter((n) => !n.includes('.'));
}

/** Every name a body reads, once each, in source order — through either grammar. */
function namesIn(expr: string): string[] {
  let refs: string[] | undefined;
  try {
    refs = referencedNames(parseExpr(expr));
  } catch {
    refs = quantityRefsIn(expr, true);
  }
  return [...new Set(refs ?? [])];
}

/**
 * What the message of the relation `id` says of values that nobody gives, but for those read through an end of a connection: beside what is said
 * of an end it stays said, as only the author can add one ({@link connectionRefusal} names those behind the end).
 */
function lackedBeside(model: Model, id: ElementId, message: string): string[] {
  const causes = [...message.matchAll(/(?:^Could not evaluate: |; )(([^;]+?) has no value [^;]*nothing specialises it)(?=;|$)/g)];
  return causes.filter(([, , name]) => endOn(model, model.require(id).ownerId ?? id, name!) === undefined).map(([, cause]) => cause!);
}

/** The {@link chainCause} of each feature chain a body reads that `scope` has no value for, where one can be named. */
function chainCausesIn(model: Model, el: ElementRecord, expr: string, scope: Scope, pass: ScalarPass): string[] {
  return namesIn(expr)
    .filter((n) => n.includes('.') && scope(n) === undefined)
    .map((n) => chainCause(model, el, n, pass))
    .filter((c): c is string => c !== undefined);
}

/** `Common::t`, or "a constraint in Common" for an unnamed one; `R::b::t` for one that `b` in R says. */
function targetName(model: Model, el: ElementRecord, through: readonly ElementRecord[] = []): string {
  const holder = el.ownerId != null ? model.get(el.ownerId) : undefined;
  // What the body of a `satisfy` says is said of its requirement.
  const owner = holder?.eClass !== 'Satisfy' ? holder : model.get(holder.target?.[0] ?? String(holder.attrs.isAbout ?? ''));
  const ownerName = [owner, ...through].map(nameOf).join('::');
  const own = el.declaredName ?? el.declaredShortName;
  return own ? quotePath(`${ownerName}::${own}`) : `a constraint in ${quotePath(ownerName)}`;
}

/**
 * `LA::m` — the context's name and the feature's, as the findings print it.
 * An unnamed redefinition (`attribute :>> mass = 5`) is named by the measure
 * it redefines, as the notation means it to be.
 */
function shortName(model: Model, f: ElementRecord | undefined, measure?: string): string {
  if (!f) return '?';
  const own = f.declaredName ?? f.declaredShortName ?? measure ?? effectiveNameOf(model, f) ?? nameOf(f);
  const owner = f.ownerId != null ? model.get(f.ownerId) : undefined;
  return owner ? `${effectiveNameOf(model, owner) ?? satisfyNameOf(model, owner) ?? nameOf(owner)}::${own}` : own;
}

function nameOf(el: ElementRecord | undefined): string {
  if (!el) return '?';
  return el.declaredName ?? el.declaredShortName ?? `«${el.eClass}»`;
}

/**
 * A bound value as an instance reports it, to six significant figures. A
 * dimensioned quantity is shown as it was COMPARED — in its own unit, or in
 * the coherent SI unit when it carries none (a derivation): the scalar
 * `0.9846` of `640 [Wh] / 650 [W]` is hours to no one, and printed beside
 * `>= 45.0 [min]` it read as a miss of a target it meets.
 */
function displayOf(b: Bound): { value?: number | boolean | string; unit?: string } {
  const round = (n: number): number => (Number.isFinite(n) ? Number(n.toPrecision(6)) : n);
  const q = b.quantity;
  if (q && !dimEqual(q.dimension, DIMENSIONLESS)) {
    if (q.unit) return { value: round(q.magnitude), unit: q.unit };
    const [unit] = unitsOfDimension(q.dimension);
    return unit && unit !== 'unit' ? { value: round(q.magnitude), unit } : { value: round(q.magnitude) };
  }
  const v = b.value;
  if (typeof v === 'number') return { value: round(v) };
  if (typeof v === 'boolean' || typeof v === 'string') return { value: v };
  return {};
}

/**
 * Gate (e) as the validation surface reads a body — {@link bareLiteralRefusal}
 * over the features this pass binds its names to, a specialiser standing for
 * a measure or a feature an equation fixes included — as the refusal message,
 * or `undefined` when the scalar fallback may run. The rule, what counts as a
 * derived operand ({@link derivedOperand}), what a value with a bare number
 * against a derived dimension inside it is ({@link valueFaultOf}) and the
 * sentence are the solver lane's, so the numeric surface, the literal engine
 * and the SMT engine refuse exactly these bodies, for the same reason; only
 * the binding of names to features is this surface's own. `markers` are the
 * body's lowered `[unit]` literals, when it carries any.
 */
function derivedBareLiteralRefusal(
  model: Model,
  el: ElementRecord,
  node: ExprNode,
  pass: ScalarPass,
  bindings?: ReadonlyMap<string, Bound>,
  markers: MarkerDimensions = NO_MARKERS,
  answer: (name: string) => ScalarAnswer | undefined = combinedAnswer(model, el, pass),
  inMagnitudes = false,
): string | undefined {
  const ownerIds = el.ownerId != null ? idsIn(pass, el.ownerId) : undefined;
  const selfIds = el.attrs.bodyPutIn === true ? undefined : idsIn(pass, el.id);
  // A name read through a specialiser is that feature here: its derivation
  // is the one a bare literal would be compared against.
  const readOf = (name: string): { id: ElementId; q?: Quantity; derivation: FeatureDerivation } | undefined => {
    const bound = bindings?.get(name);
    const id = bound?.featureId ?? ownerIds?.get(name) ?? selfIds?.get(name);
    if (id === undefined) return undefined;
    const derivation = bound?.derivation ?? dimensionClaimDetail(model, id, pass.memo);
    return { id, q: bound ? bound.quantity : derivation.q, derivation };
  };
  // A feature with no value of its own has the one a binding gives it (`bind bb = u;`), and is in no list of valued names.
  const all = (at: ElementId | null, path: string): ElementId | undefined => (at === null ? undefined : pass.definitions.scope(at, 'all').get(path));
  const idOf = (path: string): ElementId | undefined => readOf(path)?.id ?? all(el.ownerId, path) ?? all(el.id, path);
  const foreign = foreignUnitFault(node, (path) => {
    if (markers.has(path)) return 'known';
    const id = idOf(path);
    return id === undefined ? 'number' : foreignAmountOf(model, id, pass.memo);
  });
  if (foreign !== undefined) return `Could not evaluate: ${foreign}`;
  const read = unitsRead(model, idOf, pass.memo, (path) => bindings?.has(path) !== true, answer);
  // A number a binding carries into a feature of no unit and no kind is read in none, and that is said where it is ({@link ScalarAnswer.unconverted}).
  const unitOf = (path: string): Stored | undefined => (bindings?.has(path) !== true && answer(path)?.unconverted !== undefined ? undefined : read(path));
  const mixed = markers.size > 0 ? undefined : mixedUnitsFault(node, unitOf, inMagnitudes);
  if (mixed !== undefined && mixedUnitsFault(node, (path) => storedAs(model, idOf(path), path, pass.memo)) !== undefined) return `Could not evaluate: ${mixed}`;
  const refusal = bareLiteralRefusal(
    node,
    (path) => {
      const lowered = markers.get(path);
      if (lowered) return lowered.dimension;
      const read = readOf(path);
      return read?.q?.dimension ?? read?.derivation.derived ?? DIMENSIONLESS;
    },
    (path) => {
      if (markers.has(path)) return undefined;
      const read = readOf(path);
      if (!read) return undefined;
      const derived = derivedOperand(dimensionalFacets(model, read.id).unit, read.derivation);
      const valueFault = valueFaultOf(model, read.id, pass.memo);
      return { ...(derived ? { derived } : {}), ...(valueFault ? { valueFault } : {}) };
    },
  );
  // Of a value computed from quantities that sentence says more.
  const why = refusal ?? mixed;
  return why && `Could not evaluate: ${why}`;
}

/**
 * A refusal in a part of a body that a VERDICT did not read, as the refusal
 * message — or `undefined`.
 *
 * `and` and `or` decide without their second operand: `e >= 45.0 [min] or e <=
 * 60.0` is true from its first, and the bare `60.0` against the derived `e`
 * never reached the unit-aware evaluator. The numeric surface and the
 * verification engines ask what a relation reads of the whole relation
 * ({@link readRefusalOf}) — an SMT encoding has no operand it may leave
 * unread — so this surface does too: an operand whose derivation it refuses
 * (one an equation defines is refused where it is bound, before any verdict),
 * a point on an offset scale in arithmetic, and gate (e) ({@link
 * derivedBareLiteralRefusal}), in that order, each in the sentence it gives
 * where it does read them.
 *
 * A name this surface reads NO value for here ({@link unreadValuesOf}) is not
 * among them: the engines read it as a symbol nothing pins, so a verdict
 * decided without it — `flag > 0.0 or p.e <= 1.0` — stands on every surface.
 */
function unreadRefusal(
  model: Model,
  el: ElementRecord,
  node: ExprNode,
  pass: ScalarPass,
  bindings?: ReadonlyMap<string, Bound>,
  markers: MarkerDimensions = NO_MARKERS,
  answer?: (name: string) => ScalarAnswer | undefined,
): string | undefined {
  const names = [...new Set(referencedNames(node))].filter((n) => !markers.has(n));
  const idOf = (name: string): ElementId | undefined =>
    scopesOf(el).map((scope) => idsIn(pass, scope).get(name)).find((id) => id !== undefined);
  for (const name of names) {
    if (bindings?.has(name)) continue;
    const id = idOf(name);
    const refused = id !== undefined ? refusalSentence(dimensionClaimDetail(model, id, pass.memo), name, false) : undefined;
    if (refused) return `Could not evaluate: ${refused}`;
  }
  // A point on an offset scale in arithmetic, where the unit-aware evaluator
  // did not reach it (`flag > 0.0 or t2 == 20.0`, `t2` an identity of a °C
  // value): the solver lane refuses that body whole, in this sentence.
  const units = new Map<string, string>();
  const point = offsetFaultIn(node, (name) => {
    if (markers.has(name)) return false;
    const id = bindings?.get(name)?.featureId ?? idOf(name);
    const q = bindings?.get(name)?.quantity ?? (id !== undefined ? dimensionClaimDetail(model, id, pass.memo).q : undefined);
    if (!q?.absolute) return false;
    units.set(name, q.unit ?? name);
    return true;
  });
  if (point !== undefined) return `Could not evaluate: ${describeReason('offset', units.get(point))}`;
  return derivedBareLiteralRefusal(model, el, node, pass, bindings, markers, answer);
}

/**
 * {@link unreadRefusal} of a body the unit-aware evaluator DECIDED, `judged`,
 * read conjunct by conjunct in KerML order (K1).
 *
 * KerML evaluates `and` left to right and does not evaluate the second operand
 * of a false first one (KerML 7.4.9.2): `p.L == 50.0 [kg] and p.L <= 5.0 [kg]
 * and p.M >= p.L` at L = 50 kg is false at its second conjunct, and the third,
 * which gate (e) refuses, is never read. So a violated conjunction stands
 * where a conjunct ({@link conjunctsOf}) reads violated, every conjunct before
 * it reads satisfied or reads a name with no value (absorbed, as F6 absorbs
 * `u and false`), and none up to it is refused — each read on its own, as
 * the body it would be written alone. Any other case, a refused or undecided
 * conjunct first included (`refused and false` stays a refusal), keeps the
 * whole body's refusal, as does a satisfied body: every operand of a true
 * conjunction is read.
 */
function decidedRefusal(
  model: Model,
  el: ElementRecord,
  judged: Judgement,
  expr: string,
  node: ExprNode,
  pass: ScalarPass,
  opts: ConstraintQuantityOptions,
  bindings?: ReadonlyMap<string, Bound>,
  markers: MarkerDimensions = NO_MARKERS,
): string | undefined {
  const answer = combinedAnswer(model, el, pass, opts.instance);
  const whole = unreadRefusal(model, el, node, pass, bindings, markers, answer);
  // `judged` read the element's own body: a conjunct of any other text is no part of that verdict.
  if (whole === undefined || judged.result !== 'violated' || expr !== el.attrs.expression) return whole;
  const parts = conjunctsOf(expr);
  if (parts.length < 2) return whole;
  for (const part of parts) {
    if (unreadRefusal(model, el, part.node, pass, bindings, part.literals, answer)) return whole;
    const read = unitAwareVerdict(model, { ...el, attrs: { ...el.attrs, expression: part.text } }, part.text, opts);
    // A name with no value is absorbed by a false conjunct after it (`u and false`, F6); any other unknown is not.
    if (!('result' in read)) {
      if (read.reason === 'unresolved') continue;
      return whole;
    }
    if (read.result === 'violated') return undefined;
    if (read.result !== 'satisfied') return whole;
  }
  return whole;
}

/** Every dotted reference in an expression tree, in source order. */
function referencedNames(node: ExprNode): string[] {
  switch (node.kind) {
    case 'ref':
      return [refText(node)];
    case 'unary':
      return referencedNames(node.operand);
    case 'binary':
      return [...referencedNames(node.left), ...referencedNames(node.right)];
    case 'if':
      return [...referencedNames(node.cond), ...referencedNames(node.then), ...referencedNames(node.else)];
    default:
      return [];
  }
}

/** Merge the owner scope and the element's own scope (owner takes priority). */
function combinedScope(model: Model, el: ElementRecord, pass: ScalarPass, inst?: string): Scope {
  const answer = combinedAnswer(model, el, pass, inst);
  return (name: string) => answer(name)?.value;
}

/**
 * {@link combinedScope}, as the scalar scope's answers: the owner's when it has
 * a value, else the element's own. Where the model writes bindings, the scope
 * reads each name in the owner's own instance (A.2.7) — the generic instance
 * the relation is read in — so a name a binding carries into one instance is
 * that instance's own (M2's `q.p.m2` = −40, not Q's 9). Read in another place
 * than it is written in, a name that place has is of that place: where it has
 * no value there, what is written elsewhere is no value of it.
 */
function combinedAnswer(
  model: Model,
  el: ElementRecord,
  pass: ScalarPass,
  inst?: string,
): (name: string) => ScalarAnswer | undefined {
  const at = inst ?? (readsPerInstance(model) && el.ownerId != null ? pass.definitions.instanceNameOf(el.ownerId) : undefined);
  return (name: string) => {
    const fromOwner = el.ownerId != null ? answerFor(model, el.ownerId, name, pass, at) : undefined;
    if (fromOwner?.value !== undefined || !scopesOf(el).includes(el.id)) return fromOwner;
    if (el.ownerId != null && model.get(el.id)?.ownerId !== el.ownerId && idsIn(pass, el.ownerId).has(name)) return fromOwner;
    const fromSelf = answerFor(model, el.id, name, pass, at);
    return fromSelf?.value !== undefined ? fromSelf : (fromOwner ?? fromSelf);
  };
}
