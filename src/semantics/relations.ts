/**
 * The relation layer: how a constraint body becomes a numeric relation, and the
 * dimensional gates that decide whether it may be judged at all.
 *
 * The charter of this module, in one line: **encode after the gates; report
 * what the gates refuse.** Every consumer — the numeric solver of
 * {@link ./solver}, and any second engine standing behind the same gates —
 * lowers a body with {@link parseRelationBody}, resolves its names with
 * {@link relationScope}, asks {@link relationRefused} whether the body is a
 * numeric relation at all, and asks {@link scaleOfRelation} how (or whether) it
 * may be read in SI. A relation a gate refuses is REPORTED with its reason and
 * never judged; a relation no gate refuses is encoded from the same scale map
 * every other consumer would build, so two engines cannot answer one model
 * differently by disagreeing about units.
 *
 * These functions lived inside {@link ./solver} while it was their only caller.
 * They are lifted here unchanged — same gate order, same memoisation
 * ({@link DerivationMemo} is threaded in by the caller, never created here) —
 * so that "encodability is the same gate the numeric surface applies" is true
 * because it calls the same functions, not because two implementations were
 * written to agree.
 *
 * {@link Dimension} and {@link INDETERMINATE} are exported alongside
 * {@link OperandDimension} so a caller can destructure the result of
 * {@link nodeDimension} without reaching into {@link ./units}.
 *
 * Pure and deterministic: nothing here reads or writes anything but its
 * arguments.
 */

import { isUsage, type ElementId, type ElementRecord, type Model } from '@core/index';
import { definedSideOf, hasStatedValue, sharedDefinitions, statedAgainstBoundSomewhere, statedValueOf, unreadTypedBodySentence } from './defining-equation';
import { DOUBLE_DIGITS, literalExponent, mapExpr, refKey, refText, significantDigitsOf, type ExprNode } from './expr';
import { isGivenNearer, isMeantElsewhere, resolveFullName } from './bind';
import { effectiveNameOf, redefinedClosure } from './inheritance';
import { asOneNumber } from './numbers-put-in';
import {
  boundTo,
  declaredFacetsOf,
  derivationOf,
  derivedDimensionOf,
  dimensionClaim,
  dimensionalFacets,
  operandDerivation,
  refusalSentence,
  type DerivationMemo,
  type FeatureDerivation,
  type QReason,
} from './units-eval';
import {
  DIMENSIONLESS,
  UNIT_REGISTRY,
  dimEqual,
  dimToString,
  divideDim,
  multiplyDim,
  powDim,
  resolveUnit,
  siSymbolOf,
  type Dimension,
} from './units';
import { parseRelationBody, type LoweredBody, type LoweredLiteral, type MarkerDimensions } from './unit-literals';

/** Re-exported so a caller can name the two halves of an {@link OperandDimension}. */
export type { Dimension };

/* ─────────────────────────── unit scaling ────────────────────────────── */

/**
 * The affine map taking a feature's STORED magnitude into SI:
 * `si = value · factor + offset`. `factor` is 1 for a feature that declares a
 * quantity kind but no unit (SI by convention) and for a plain dimensionless
 * number (which is its own SI value).
 */
export interface UnitScale {
  factor: number;
  offset: number;
  /**
   * The physical dimension the feature's magnitude carries — `DIMENSIONLESS`
   * for a plain number. It is the DIMENSION, not a boolean "is dimensioned",
   * because gate (c) has to tell a length from a duration: comparing two
   * operands that are merely both dimensioned is exactly the mismatch the
   * unit-aware evaluator refuses.
   */
  dimension: Dimension;
}

/** featureId → its {@link UnitScale}, for the variables of one relation. */
export type ScaleMap = Map<ElementId, UnitScale>;

/** A dimensionless multiplier: its own SI value. */
const PLAIN_SCALE: UnitScale = { factor: 1, offset: 0, dimension: DIMENSIONLESS };

/** Does this scale carry a physical dimension at all? */
function isDimensioned(s: UnitScale): boolean {
  return !dimEqual(s.dimension, DIMENSIONLESS);
}

/**
 * Is there anything to CONVERT on this scale — a dimension, a factor, or an
 * origin?
 *
 * Asking `isDimensioned` alone missed the units that are deliberately
 * DIMENSION ONE and still carry a factor: the ISO 80000-13 information units
 * (byte and octet 8, hartley log₂10, nat 1/ln2, and every binary prefix — KiB
 * 8192). `2 [B] == need [bit]` then stayed verbatim and solved `need` to 2
 * where the model says 16, while the row published "violated by 0".
 */
function isScaled(s: UnitScale): boolean {
  return isDimensioned(s) || s.factor !== 1 || s.offset !== 0;
}

/** Is this feature's magnitude read on an offset (affine) scale — °C, °F? */
function isAbsoluteScale(s: UnitScale | undefined): boolean {
  return s !== undefined && s.offset !== 0;
}

/**
 * The storage-unit scale of one feature, or `undefined` when the solver must
 * refuse to scale the relation it appears in.
 *
 * The storage unit is the feature's DECLARED unit; failing that, the coherent
 * SI unit of its declared ISQ kind (or of the dimension its value expression
 * — a calculation's value body included — the asserted equation that defines
 * it, or the derived value a binding holds it to, derives to — {@link
 * derivedDimensionOf}) — "SI by convention", the same reading the unit-aware
 * evaluator gives a unit-less kinded feature; failing that, the value is a
 * plain number.
 * An unresolvable unit is a refusal, never a silent factor of 1 (the
 * `unknown-unit` rule warns about exactly that spelling).
 *
 * The facets are those the value is DECLARED in ({@link declaredFacetsOf}):
 * the implicit copy a binding ends at (`bind p.load = L`) is P's `load` at
 * that end, and stored in P's `load`'s unit. Stored as a plain number, it read
 * a bound 20 [kg] as 20 against P's `cap = 10000.0 [g]` as 10000 — gate (c)
 * kept both raw — and proved `load <= cap`; and it stored q's `L = 5000.0 [g]`
 * as 5000, so `load <= cap` against 10 [kg] was refuted.
 */
export function storageScaleOf(model: Model, id: ElementId, memo: DerivationMemo): UnitScale | undefined {
  const facets = declaredFacetsOf(model, id);
  if (facets.unit !== undefined) {
    const u = resolveUnit(facets.unit);
    if (!u) return undefined; // gate (a): a unit nothing can convert
    return { factor: u.factorToSI, offset: u.offsetSI ?? 0, dimension: u.dimension };
  }
  const kind = facets.kindDimension ?? derivedDimensionOf(model, id, memo);
  if (kind) return { factor: 1, offset: 0, dimension: kind };
  return PLAIN_SCALE;
}

/** Operators whose two operands must share a dimension (the gate-(c) set). */
const DIMENSION_SENSITIVE = new Set(['==', '=', '!=', '<', '<=', '>', '>=', '+', '-']);

/**
 * Decide whether a relation may be judged in SI, and with what per-variable
 * scaling. Returns `undefined` to leave the relation in raw magnitudes — the
 * behaviour every unitless model has always had.
 *
 * The gates, each of which exists because scaling past it produces a CONFIDENT
 * WRONG number rather than a merely unhelpful one:
 *
 *  (a) every variable resolves to a storage scale — a known unit, a declared
 *      ISQ kind, a derived dimension, or a plain number;
 *  (b) a variable on an offset (affine) scale is scaled like any other, because
 *      the affine map is MONOTONE and so an ORDERING may be judged in kelvin —
 *      which is what `compareQ` already does on the other surface. What may not
 *      be judged is arithmetic on such a variable (°C differences and
 *      equalities are not offset-invariant); that is a REFUSAL, and
 *      {@link relationRefused} drops the whole relation rather than leaving it
 *      here to be read in raw magnitudes;
 *  (c) the two operands of every comparison, `==`, `+` and `-` carry the SAME
 *      dimension. That covers two distinct wrongs with one predicate. A
 *      DIMENSIONLESS operand meeting a dimensioned one is the declared-unit
 *      contract: `range = 5.0 [km]` against `<= 10.0` reads the literal in
 *      kilometres on both surfaces, and SI-scaling it would turn a satisfied
 *      constraint into `5000 <= 10`. Two DIFFERENT dimensions meeting
 *      (`v.d >= v.t`, a length against a duration) is a question no scaling can
 *      answer — the unit-aware evaluator refuses it, so scaling it here would
 *      publish a confident SI verdict against a refusal. Operands under `*` and
 *      `/` combine dimensions instead of having to match, so a bare literal
 *      there is a multiplier and never blocks scaling. The contract needs a
 *      DECLARED unit to read the literal in, and a dimension that comes only
 *      from a derivation has none: that relation is refused outright, by gate
 *      (e) ({@link derivedBareLiteral});
 *  (d) no variable's value expression `dimensionClaim`s a `mismatch` — a `Real`
 *      hand-converted with `* 60.0` derives to a duration while claiming to be
 *      a number, and scaling it would report 170 141 s (the factor-60 hazard
 *      the validation surface already refuses).
 *
 * A relation whose body carries `[unit]` LITERALS is dimensional by force
 * (`forced`): its literals are already lowered to SI, so leaving its variables
 * unscaled would compare kilograms with grams. Such a relation is dropped from
 * the equation set when a gate refuses it, and reported `unknown` — never
 * judged — on the check surface.
 */
export function scaleOfRelation(
  model: Model,
  vars: ElementId[],
  nodes: ExprNode[],
  nameToId: Map<string, ElementId>,
  forced: boolean,
  markers: MarkerDimensions,
  memo: DerivationMemo,
): ScaleMap | undefined {
  const scale: ScaleMap = new Map();
  let anyScaled = forced;
  for (const id of vars) {
    const s = storageScaleOf(model, id, memo);
    if (!s) return undefined; // (a)
    if (dimensionClaim(model, id, memo) === 'mismatch') return undefined; // (d)
    scale.set(id, s);
    if (isScaled(s)) anyScaled = true; // (b) an origin counts as much as a factor
  }
  if (!anyScaled) return undefined; // nothing to convert — stay verbatim
  for (const node of nodes) {
    if (nodeDimension(node, scale, nameToId, markers) === INDETERMINATE) return undefined; // (c)
  }
  return scale;
}

export type { MarkerDimensions };

/**
 * Does this relation body contain a dimensional fault the unit-aware evaluator
 * REFUSES — two different, both-dimensioned operands where they had to match
 * (`d [m] >= t [s]`), or a dimensioned exponent?
 *
 * Such a relation is not a numeric relation at all, so it is dropped from the
 * equation/inequality sets rather than merely left unscaled. Gate (c) only
 * declines to SI-SCALE it, which keeps its residual in the relation set — and
 * `solveFeasible`/`optimize` read that residual directly, with no unit-aware
 * verdict in front of them the way `checkConstraintsNumeric` of
 * {@link ./solver} has. That published `feasible: false` with a violation of
 * 2995 (5 km − 3000 s, a subtraction of unrelated magnitudes) for a relation
 * `analysisReport` reports as an unknown, and drove a free LENGTH to −1 metre
 * to satisfy a bound in SECONDS.
 *
 * A DIMENSIONLESS operand is NOT a clash: `range = 5 [km]` against `<= 10.0`
 * is the declared-unit contract, and `n : Real; n == km` is how the solver
 * learns `n` — both stay in the set, exactly as gate (c) leaves them unscaled.
 */
function hasDimensionalFault(
  node: ExprNode,
  scale: ScaleMap,
  nameToId: Map<string, ElementId>,
  markers: MarkerDimensions,
): boolean {
  const dim = (n: ExprNode): OperandDimension => nodeDimension(n, scale, nameToId, markers);
  switch (node.kind) {
    case 'unary':
      return hasDimensionalFault(node.operand, scale, nameToId, markers);
    case 'if':
      return (
        hasDimensionalFault(node.cond, scale, nameToId, markers) ||
        hasDimensionalFault(node.then, scale, nameToId, markers) ||
        hasDimensionalFault(node.else, scale, nameToId, markers)
      );
    case 'binary': {
      if (
        hasDimensionalFault(node.left, scale, nameToId, markers) ||
        hasDimensionalFault(node.right, scale, nameToId, markers)
      ) {
        return true;
      }
      const l = dim(node.left);
      const r = dim(node.right);
      if (l === INDETERMINATE || r === INDETERMINATE) return false; // not decidable here
      if (node.op === '^') return !dimEqual(r, DIMENSIONLESS);
      if (!DIMENSION_SENSITIVE.has(node.op)) return false;
      if (dimEqual(l, DIMENSIONLESS) || dimEqual(r, DIMENSIONLESS)) return false;
      return !dimEqual(l, r);
    }
    default:
      return false;
  }
}

/** The operators an ABSOLUTE (offset-scale) operand may appear directly under. */
const ORDERING_OPS = new Set(['<', '<=', '>', '>=']);
/** The operators that combine two BOOLEANS, under which an ordering may sit. */
const BOOLEAN_OPS = new Set(['and', 'or', 'xor', 'implies']);

/** The first name an expression reads that `isPoint` says is a point on an offset scale. */
function firstPointIn(node: ExprNode, isPoint: (path: string) => boolean): string | undefined {
  switch (node.kind) {
    case 'ref': {
      const path = refKey(node);
      return isPoint(path) ? path : undefined;
    }
    case 'unary':
      return firstPointIn(node.operand, isPoint);
    case 'binary':
      return firstPointIn(node.left, isPoint) ?? firstPointIn(node.right, isPoint);
    case 'if':
      return firstPointIn(node.cond, isPoint) ?? firstPointIn(node.then, isPoint) ?? firstPointIn(node.else, isPoint);
    default:
      return undefined;
  }
}

/**
 * Does this relation body do ARITHMETIC on an offset (affine) scale — the fault
 * the unit-aware evaluator answers `offset` to?
 *
 * A °C value may be ORDERED (the affine map is monotone: `t2 >= 300 [K]` is a
 * real question with a real answer, and `compareQ` answers it), so a bare
 * reference to an absolute directly under `<`, `<=`, `>`, `>=` is fine.
 * Anywhere else — `+`, `-`, `*`, `/`, `==`, `!=`, an exponent, a negation, even
 * one step deeper under an ordering (`temp - ambient <= 5.0`) — the scale's
 * origin does not cancel and no reading of the magnitudes is the author's.
 *
 * Refusing here (rather than merely declining to SI-scale, which is what
 * gate (b) used to do) is what keeps the relation OUT of the equation and
 * inequality sets: `solveFeasible` and `optimize` read those residuals with no
 * unit-aware verdict in front of them, so a °C relation left in raw magnitudes
 * reported `100 >= 350` — infeasible for 100 °C against 350 K, which holds.
 * It also let an author's `dT == t1` PIN a kelvin-storage feature at 20 from a
 * question the unit-aware evaluator declines to answer at all. (An IDENTITY is
 * the deliberate exception: a BINDING, or a feature value that is a bare
 * reference, states that two values are the same rather than asking whether
 * they are, so it converts across the affine map — see `identity` in
 * {@link relationRefused} and `bindingEquation` of {@link ./solver}, which
 * bypasses this entirely.)
 */
function hasOffsetFault(
  node: ExprNode,
  scale: ScaleMap,
  nameToId: Map<string, ElementId>,
): boolean {
  return offsetFaultIn(node, (path) => isAbsoluteScale(scale.get(nameToId.get(path) ?? ''))) !== undefined;
}

/**
 * The first name read where an offset scale's origin does not cancel —
 * {@link hasOffsetFault}'s rule over any reading of which names are POINTS on
 * such a scale — or `undefined`.
 */
export function offsetFaultIn(node: ExprNode, isPoint: (path: string) => boolean): string | undefined {
  switch (node.kind) {
    case 'binary': {
      if (ORDERING_OPS.has(node.op)) {
        const side = (n: ExprNode): string | undefined => (n.kind === 'ref' ? undefined : firstPointIn(n, isPoint));
        return side(node.left) ?? side(node.right);
      }
      if (BOOLEAN_OPS.has(node.op)) return offsetFaultIn(node.left, isPoint) ?? offsetFaultIn(node.right, isPoint);
      return firstPointIn(node, isPoint);
    }
    case 'unary':
      return node.op === 'not' ? offsetFaultIn(node.operand, isPoint) : firstPointIn(node, isPoint);
    case 'if':
      return (
        offsetFaultIn(node.cond, isPoint) ?? firstPointIn(node.then, isPoint) ?? firstPointIn(node.else, isPoint)
      );
    default:
      return firstPointIn(node, isPoint);
  }
}

/**
 * The unit of the first operand that is a POINT on an offset scale read where
 * its origin does not cancel, though the scale map does not say so — or
 * `undefined`. That operand is a value that is an IDENTITY of a °C feature
 * (`t2 = t1`): the solver lane stores it in kelvin, so gate (b) reads it as an
 * amount, while the unit-aware evaluator reads the point it is and refuses
 * `t2 == 20.0` as offset arithmetic before it asks gate (e). The validation
 * surface named the offset, the verification engines `derived-bare-literal`;
 * both now name the offset, in the unit-aware evaluator's sentence. Names in
 * `skip` are read as nothing ({@link operandRefusal}).
 */
export function absoluteOperandFault(
  model: Model,
  node: ExprNode,
  nameToId: ReadonlyMap<string, ElementId>,
  markers: MarkerDimensions,
  memo: DerivationMemo,
  skip: ReadonlySet<string> = NO_NAMES,
): string | undefined {
  const units = new Map<string, string>();
  const path = offsetFaultIn(node, (p) => {
    if (markers.has(p) || skip.has(p)) return false;
    const id = nameToId.get(p);
    const q = id !== undefined ? operandDerivation(model, id, memo)?.derivation.q : undefined;
    if (!q?.absolute) return false;
    units.set(p, q.unit ?? p);
    return true;
  });
  return path === undefined ? undefined : units.get(path);
}

/**
 * {@link hasDimensionalFault} and {@link hasOffsetFault} over one relation
 * body, scaled by its own vars — the two faults that make a body no numeric
 * relation at all, so it is dropped from the relation set rather than judged.
 *
 * `identity` exempts the offset half for a relation that STATES an identity of
 * two physical values rather than asking one — a binding, or a feature value
 * that is a bare reference (`attribute t3 : TemperatureValue = t1`). Such a
 * relation publishes no verdict anywhere, so there is no question to decline;
 * refusing it instead made the feature vanish from `SolveResult.values` with
 * nothing saying why, while the same identity written `bind` converted.
 *
 * Gate (e) is asked on its own ({@link derivedBareLiteral}), with the other
 * refusals of what a relation READS: each is a refusal with its own reason,
 * and the validation surface's sentence for it (`readRefusalOf` in
 * ./evaluate-model).
 */
export function relationRefused(
  model: Model,
  node: ExprNode,
  vars: ElementId[],
  nameToId: Map<string, ElementId>,
  markers: MarkerDimensions,
  memo: DerivationMemo,
  identity = false,
): boolean {
  const scale: ScaleMap = new Map();
  for (const id of vars) {
    const s = storageScaleOf(model, id, memo);
    if (s) scale.set(id, s);
  }
  if (hasDimensionalFault(node, scale, nameToId, markers)) return true;
  return !identity && hasOffsetFault(node, scale, nameToId);
}

/* ──────────── gate (e): a bare number against a derived dimension ──────────── */

/**
 * What gate (e) knows of an operand whose dimension comes ONLY from a
 * derivation — a value expression, or the asserted equations that define it,
 * with no declared unit and no declared ISQ kind.
 */
export interface DerivedOperand {
  /** The dimension the derivation gives it. */
  dimension: Dimension;
  /**
   * The type it is declared with, when it has one: the repair the refusal
   * names differs, because an UNTYPED operand is usually a ratio whose inlined
   * constant lost its unit.
   */
  typeName?: string;
}

/** Gate (e)'s finding: the operand a bare number met, as the body names it. */
export interface DerivedBareLiteral extends DerivedOperand {
  /** The name as the body writes it (`e`, `uav.endurance`). */
  name: string;
  /** The body's first numeric literal, for the repair's example (`45.0`). */
  literal: string;
}

/**
 * THE rule of what gate (e) calls a derived operand, on every surface: the
 * {@link DerivedOperand} a feature is, given its declared unit and the
 * derivation its magnitude comes from — or `undefined` when a unit is
 * declared (the bare literal is read in it), when there is no derivation (a
 * literal, kinded or not, keeps the declared-unit contract), when the
 * derivation is dimensionless (a kind over unitless inputs relabels it, as it
 * does a literal), or when it disagrees with the feature's type (that is the
 * `mismatch` refusal's, which every surface asks first).
 *
 * What decides is whether the VALUE is derived from dimensioned quantities, not
 * whether the feature declares a kind: `e : DurationValue = capacity / power`
 * is as much a derivation as `e = capacity / power`, and the scalar fallback of
 * the validation surface reads it unit-blind (0.98) either way, so the solver
 * lane — which read the literal in the kind's SI unit — compared 3544.6 s with
 * 45 and proved what the validation surface refused. The validation surface
 * passes the derivation it binds a name to; the solver lane, its own
 * ({@link derivedOperandOf}).
 */
export function derivedOperand(unit: string | undefined, d: FeatureDerivation | undefined): DerivedOperand | undefined {
  if (unit !== undefined) return undefined;
  if (!d?.derived || dimEqual(d.derived, DIMENSIONLESS) || d.claim === 'mismatch') return undefined;
  return { dimension: d.derived, ...(d.typeName !== undefined ? { typeName: d.typeName } : {}) };
}

/** {@link derivedOperand} of a feature as the solver lane reads it. */
function derivedOperandOf(model: Model, id: ElementId, memo: DerivationMemo): DerivedOperand | undefined {
  return derivedOperand(dimensionalFacets(model, id).unit, derivationOf(model, id, memo));
}

/** What a part of a relation is an amount of, for {@link foreignUnitFault}: a plain number, a dimension the registry knows, or a unit it does not. */
type Amount = 'number' | 'known' | 'compound' | { unit: string };

/**
 * GATE (f): does this relation body set a value in a unit nothing here converts (`cost = 5.0 [EUR]`, a typo) beside a quantity of
 * another unit? The sentence it is refused with, or `undefined`.
 *
 * Such a value was read as its bare number: `5.0 [nosuch] >= 2.0 [m]` was proved. Two values in the ONE unknown unit compare, add
 * and subtract as they stand, whatever it is; a bare number beside one is in that unit, the declared-unit contract gate (c) keeps
 * for a known one; a multiple by a number stays in it, and a quotient of two is a number. Anything else has no conversion.
 *
 * `amountOf` gives what a name is: the unit is looked for through the value it is computed from too ({@link foreignAmountOf}).
 */
export function foreignUnitFault(node: ExprNode, amountOf: (path: string) => Amount | string): string | undefined {
  let fault: string | undefined;
  const no = (why: string): Amount => {
    fault ??= why;
    return 'compound';
  };
  const said = (a: Amount): string => (typeof a === 'object' ? `a value in \`${a.unit}\`` : a === 'compound' ? 'a product or a power of such a value' : 'a quantity in another unit');
  const meet = (l: Amount, r: Amount): Amount => {
    if (typeof l !== 'object' && l !== 'compound' && typeof r !== 'object' && r !== 'compound') return l === 'number' ? r : l;
    if (typeof l === 'object' && typeof r === 'object' && l.unit === r.unit) return l;
    if (typeof l === 'object' && r === 'number') return l;
    if (typeof r === 'object' && l === 'number') return r;
    const unit = typeof l === 'object' ? l.unit : typeof r === 'object' ? r.unit : undefined;
    return no(`${said(l)} meets ${said(r)}, and nothing here converts ${unit === undefined ? 'it' : `the unit \`${unit}\``}`);
  };
  const walk = (n: ExprNode): Amount => {
    switch (n.kind) {
      case 'ref': {
        const a = amountOf(refText(n));
        if (typeof a === 'object' || a === 'number' || a === 'known' || a === 'compound') return a;
        return no(a);
      }
      case 'unary': {
        const inner = walk(n.operand);
        return n.op === 'not' ? 'number' : inner;
      }
      case 'if': {
        walk(n.cond);
        return meet(walk(n.then), walk(n.else));
      }
      case 'binary': {
        const l = walk(n.left);
        const r = walk(n.right);
        if (n.op === '+' || n.op === '-' || n.op === '%') return meet(l, r);
        if (DIMENSION_SENSITIVE.has(n.op)) {
          meet(l, r);
          return 'number';
        }
        if (n.op === '*') return l === 'number' ? r : r === 'number' ? l : typeof l === 'object' || typeof r === 'object' || l === 'compound' || r === 'compound' ? 'compound' : 'known';
        if (n.op === '/') {
          if (typeof l === 'object' && typeof r === 'object' && l.unit === r.unit) return 'number';
          return r === 'number' ? l : typeof l === 'object' || typeof r === 'object' || l === 'compound' || r === 'compound' ? 'compound' : 'known';
        }
        if (n.op === '^') return l === 'number' ? 'number' : typeof l === 'object' || l === 'compound' ? 'compound' : 'known';
        return 'number';
      }
      default:
        return 'number';
    }
  };
  walk(node);
  return fault;
}

/** A quantity as its bare magnitude is written: its dimension, the factor and origin of the unit, and the name it came by. */
export interface Stored {
  dimension: Dimension;
  factor: number;
  offset: number;
  name: string;
  /** The number is in coherent SI, and what it was converted from is not written so: no bare number beside it is any clearer. */
  converted?: true;
}

/** The number zero as it is written: the same amount in every unit whose origin is that of the coherent one. */
const ZERO = 'zero';

/** Is a bare number beside this quantity the same whatever unit the quantity is written in? Only where it is in coherent SI. */
export const isCoherent = (q: Stored): boolean => sameFactor(q.factor, 1) && q.offset === 0 && q.converted !== true;

/**
 * GATE (g): does this relation body hold a bare number that says no one thing? The sentence it is refused with, or `undefined`.
 *
 * ONE RULE FOR A BARE NUMBER BESIDE A QUANTITY, on every surface. The library gives no comparison and no sum of a quantity and a
 * number, so what the number counts is this tool's reading. Read in the unit the quantity is written in, the answer followed the
 * spelling: with `m = 5.0 [t]` the clause `m + 5.0 > 5004.0` was violated, and with `m = 5000.0 [kg]` it was proved. So the
 * number is read beside a quantity in its coherent SI unit alone, where the unit written, the one the kind has by convention and
 * the one a proof converts to are the same; beside any other the relation is undecided until the number says its unit. Zero is
 * zero in each of them but the scales with an origin of their own (`t > 0.0` in °C is no statement in kelvin).
 *
 * Quantities in two units of one dimension that meet in such a body are refused too: the whole body is read in raw magnitudes
 * (gate (c)), and `m - c > 0.0` over 5000 [g] and 10 [kg] read 5000 - 10 and held. A body with no bare number beside a quantity is
 * converted to SI and is not concerned; nor is one with a `[unit]` literal, which is never read in raw magnitudes.
 *
 * `storedOf` gives the unit a name's magnitude is in; `undefined` for a plain number. `inMagnitudes`: the body is read in raw
 * magnitudes whether or not it holds a bare number (`m == c` of 5000 [g] and 5 [kg] is then 5000 == 5).
 */
export function mixedUnitsFault(node: ExprNode, storedOf: (path: string) => Stored | undefined, inMagnitudes = false): string | undefined {
  const { bare, beside, apart, mixed } = amountsMet(node, storedOf);
  if (mixed !== undefined && inMagnitudes) return `\`${mixed}\` is worked out from numbers in different units as they are written, so it says no one thing`;
  if (apart !== undefined && !bare && inMagnitudes) return `\`${apart[0]}\` and \`${apart[1]}\` are in different units, so the body cannot be read in their bare numbers`;
  if (bare && apart !== undefined) return `a bare number stands beside a quantity, and \`${apart[0]}\` and \`${apart[1]}\` are in different units, so the body has no one unit to be read in; give the number its unit`;
  return beside === undefined
    ? undefined
    : `a bare number stands beside \`${beside}\`, whose value is not in the SI unit of its kind, so the number would say another thing for each unit that value can be written in; give the number its unit`;
}

/** An amount in no one unit: its number is worked out from numbers in different units as they are written. */
const inNoUnit = (dimension: Dimension, name: string): Stored => ({ dimension, factor: Number.NaN, offset: 0, name });
const isInNoUnit = (q: Stored): boolean => Number.isNaN(q.factor);

/** The {@link Stored} of a number in coherent SI that is written in another unit, or in one nothing says; `offset` is that of such a scale. */
export const convertedNumber = (dimension: Dimension, name: string, offset = 0): Stored | undefined =>
  dimEqual(dimension, DIMENSIONLESS) ? undefined : { dimension, factor: 1, offset, name, converted: true };

/**
 * What the number `node` comes to is an amount of, worked out from the numbers its names are written as; `undefined` for a plain one.
 * Where numbers in different units meet in it as they stand, it is an amount in no one unit, a true or false too.
 */
export function writtenIn(node: ExprNode, storedOf: (path: string) => Stored | undefined): Stored | undefined {
  const { read, beside, apart, mixed } = amountsMet(node, storedOf);
  const why = beside ?? apart?.[0] ?? mixed;
  return why === undefined ? read : inNoUnit(read?.dimension ?? DIMENSIONLESS, why);
}

interface AmountsMet {
  /** What the whole is an amount of. */
  read: Stored | undefined;
  /** A bare number meets a quantity. */
  bare: boolean;
  /** The first quantity not in coherent SI that a bare number meets. */
  beside?: string;
  /** Two quantities of one dimension in two units that meet. */
  apart?: [string, string];
  /** The first name whose own number is in no one unit. */
  mixed?: string;
}

function amountsMet(node: ExprNode, storedOf: (path: string) => Stored | undefined): AmountsMet {
  let bare = false;
  let beside: string | undefined;
  let apart: [string, string] | undefined;
  let mixed: string | undefined;
  type Read = Stored | undefined | typeof ZERO;
  const quantity = (r: Read): Stored | undefined => (r === ZERO ? undefined : r);
  const meet = (left: Read, right: Read): Read => {
    const [l, r] = [quantity(left), quantity(right)];
    if (l === undefined || r === undefined) {
      const q = l ?? r;
      if (q === undefined) return left === ZERO ? right : left;
      bare = true;
      if (!isCoherent(q) && ((left !== ZERO && right !== ZERO) || q.offset !== 0)) beside ??= q.name;
      return q;
    }
    if (dimEqual(l.dimension, r.dimension) && (l.offset !== r.offset || !sameFactor(l.factor, r.factor))) apart ??= [l.name, r.name];
    return r.converted ? r : l;
  };
  const walk = (n: ExprNode): Read => {
    switch (n.kind) {
      case 'num':
        return n.value === 0 ? ZERO : undefined;
      case 'ref': {
        const of = storedOf(refText(n));
        if (of !== undefined && isInNoUnit(of)) mixed ??= refText(n);
        return of !== undefined && dimEqual(of.dimension, DIMENSIONLESS) ? undefined : of;
      }
      case 'unary': {
        const inner = walk(n.operand);
        return n.op === 'not' ? undefined : inner;
      }
      case 'if':
        walk(n.cond);
        return meet(walk(n.then), walk(n.else));
      case 'binary': {
        const left = walk(n.left);
        const right = walk(n.right);
        if (n.op === '+' || n.op === '-' || n.op === '%') return meet(left, right);
        if (DIMENSION_SENSITIVE.has(n.op)) meet(left, right);
        const [l, r] = [quantity(left), quantity(right)];
        if (n.op === '^') {
          const k = literalExponent(n.right);
          return l === undefined || k === undefined ? undefined : amount(powDim(l.dimension, k), l.factor ** k, l.name, l.converted);
        }
        if (n.op !== '*' && n.op !== '/') return undefined;
        if (r === undefined) return l;
        const by = n.op === '*' ? multiplyDim(l?.dimension ?? DIMENSIONLESS, r.dimension) : divideDim(l?.dimension ?? DIMENSIONLESS, r.dimension);
        const factor = n.op === '*' ? (l?.factor ?? 1) * r.factor : (l?.factor ?? 1) / r.factor;
        // A quotient of grams by kilograms is a number, and its bare magnitude is not that number.
        if (l !== undefined && dimEqual(by, DIMENSIONLESS) && !sameFactor(factor, 1)) apart ??= [l.name, r.name];
        return amount(by, factor, l?.name ?? r.name, l?.converted ?? r.converted);
      }
      default:
        return undefined;
    }
  };
  const read = quantity(walk(node));
  return { read, bare, ...(beside !== undefined ? { beside } : {}), ...(apart !== undefined ? { apart } : {}), ...(mixed !== undefined ? { mixed } : {}) };
}

function amount(dimension: Dimension, factor: number, name: string, converted?: true): Stored | undefined {
  return dimEqual(dimension, DIMENSIONLESS) ? undefined : { dimension, factor, offset: 0, name, ...(converted ? { converted } : {}) };
}

/** Two factors to SI that differ by no more than their rounding (`km/h` by `h` is `km`). */
function sameFactor(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-12 * Math.max(Math.abs(a), Math.abs(b));
}

/**
 * Why a body with no `[unit]` literal may not be read in the plain magnitudes of its names, each in the unit `quantities` gives
 * (none for a plain number): two dimensions that meet, arithmetic on a point of an offset scale, or gate (g).
 */
export function plainReadingFault(node: ExprNode, quantities: ReadonlyMap<string, UnitScale>): string | undefined {
  const scale: ScaleMap = new Map(quantities);
  const self = new Map([...quantities.keys()].map((n) => [n, n] as const));
  if (hasDimensionalFault(node, scale, self, new Map())) return 'the dimensions of the body do not agree';
  if (hasOffsetFault(node, scale, self)) return 'the body does arithmetic on a point of an offset scale';
  return mixedUnitsFault(node, (name) => {
    const s = quantities.get(name);
    return s === undefined || !isDimensioned(s) ? undefined : { ...s, name };
  }, true);
}

/**
 * The unit the magnitude a name reads is written in, for {@link mixedUnitsFault}. A feature that declares no unit and is bound to a
 * quantity holds what that holds, in the unit of that ({@link comesFrom}): with d at 70 [cm] and `attribute a : LengthValue;
 * bind a = d;` a bare 50 beside a says as little as beside d. One that declares a unit is read in it, whatever a binding carries.
 */
export function storedAs(model: Model, id: ElementId | undefined, name: string, memo: DerivationMemo): Stored | undefined {
  if (id === undefined) return undefined;
  const { unit, kindDimension } = declaredFacetsOf(model, id);
  const own = storageScaleOf(model, id, memo);
  const isNumber = own !== undefined && !isDimensioned(own);
  // One computed from quantities is refused for that, which says more ({@link derivedBareLiteral}).
  const partners =
    unit !== undefined || derivedOperandOf(model, id, memo) !== undefined ? []
    : isNumber || (kindDimension === undefined && !statesValue(model, id)) ? boundTo(model, id, memo)
    : comesFrom(model, id, memo);
  for (const from of partners) {
    const s = declaredFacetsOf(model, from).unit === undefined ? undefined : storageScaleOf(model, from, memo);
    if (s !== undefined && isDimensioned(s) && !isCoherent({ ...s, name })) return { ...s, name };
  }
  return own === undefined || isNumber ? undefined : { ...own, name };
}

const statesValue = (model: Model, id: ElementId): boolean => typeof model.get(id)?.attrs.value === 'string';

/**
 * The features the value of `id` comes from: what a binding makes one with it, in its own definition or in a part that says more of
 * it, and what the value of each of those is computed from.
 */
function* comesFrom(model: Model, id: ElementId, memo: DerivationMemo): Generator<ElementId> {
  const seen = new Set<ElementId>([id]);
  for (const at of seen) {
    if (at !== id) yield at;
    const f = model.require(at);
    const saysOver = model.relationshipsTo(at).filter((r) => r.eClass === 'Redefinition').flatMap((r) => r.source ?? []);
    const isOfReference = (g: ElementId): boolean => model.get(model.get(g)?.ownerId ?? '')?.attrs.isRef === true;
    for (const g of [at, ...redefinedClosure(model, f).map((x) => x.id), ...saysOver.filter(isOfReference)]) for (const partner of boundTo(model, g, memo)) seen.add(partner);
    // What the binding of a definition ends at is, in a part, what that says in its place.
    if (at !== id) for (const g of saysOver) seen.add(g);
    if (!statesValue(model, at)) continue;
    const value = valueBodyOf(model, at, operandDerivation(model, at, memo)?.derivation);
    for (const n of value === undefined ? [] : namesReadIn(value.node)) {
      const read = value!.nameToId.get(n);
      if (read !== undefined && !value!.markers.has(n) && model.has(read)) seen.add(read);
    }
  }
}

const FOREIGN = new WeakMap<DerivationMemo, Map<ElementId, Amount | string | null>>();

/**
 * What a feature's value is an amount of: its declared unit where the registry does not know it, else what its value is computed
 * from (`attribute total = fee + tax;`), or the sentence its own value is at fault with.
 */
export function foreignAmountOf(model: Model, id: ElementId, memo: DerivationMemo): Amount | string {
  let settled = FOREIGN.get(memo);
  if (settled === undefined) {
    settled = new Map();
    FOREIGN.set(memo, settled);
  }
  const had = settled.get(id);
  if (had !== undefined) return had ?? 'number';
  settled.set(id, null); // in flight: a value read back into itself says nothing more
  const own = (): Amount | string => {
    const facets = declaredFacetsOf(model, id);
    if (facets.unit !== undefined && resolveUnit(facets.unit) === undefined) return { unit: facets.unit };
    const value = valueBodyOf(model, id, operandDerivation(model, id, memo)?.derivation);
    if (value !== undefined && value.node.kind !== 'num') {
      const read = amountIn(model, value.node, value.nameToId, value.markers, memo);
      if (read !== 'number' && read !== 'known') return read;
    }
    for (const partner of facets.unit === undefined ? boundTo(model, id, memo) : []) {
      const unit = dimensionalFacets(model, partner).unit;
      if (unit !== undefined && resolveUnit(unit) === undefined) return { unit };
    }
    const scale = storageScaleOf(model, id, memo);
    return scale !== undefined && isDimensioned(scale) ? 'known' : 'number';
  };
  const found = own();
  settled.set(id, found);
  return found;
}

/** What a value expression is an amount of, or the sentence it is refused with. */
function amountIn(model: Model, node: ExprNode, nameToId: ReadonlyMap<string, ElementId>, markers: MarkerDimensions, memo: DerivationMemo): Amount | string {
  const amountOf = foreignNames(model, nameToId, markers, memo);
  const fault = foreignUnitFault(node, amountOf);
  if (fault !== undefined) return fault;
  // `x - x`: what the whole is an amount of is what it is without a fault beside itself.
  const units = new Set<string>();
  let compound = false;
  for (const n of new Set(namesReadIn(node))) {
    const a = amountOf(n);
    if (typeof a === 'object') units.add(a.unit);
    if (a === 'compound') compound = true;
  }
  if (units.size === 0) return compound ? 'compound' : 'number';
  const [unit] = units;
  return units.size > 1 || compound || foreignUnitFault({ kind: 'binary', op: '==', left: node, right: { kind: 'ref', path: ['\u0000of'] } }, (n) => (n === '\u0000of' ? { unit: unit! } : amountOf(n))) !== undefined ? 'compound' : { unit: unit! };
}

/** {@link foreignAmountOf} of each name a body reads, a lowered `[unit]` literal being a quantity. */
export function foreignNames(model: Model, nameToId: ReadonlyMap<string, ElementId>, markers: MarkerDimensions, memo: DerivationMemo): (path: string) => Amount | string {
  return (path) => {
    if (markers.has(path)) return 'known';
    const id = nameToId.get(path);
    return id === undefined ? 'number' : foreignAmountOf(model, id, memo);
  };
}

/** What gate (e) knows of one name a body reads, on whichever surface reads it. */
export interface OperandFacts {
  /** Its dimension comes only from a derivation: a bare number may not meet it. */
  derived?: DerivedOperand;
  /**
   * Why its own value has no magnitude any surface reads — a bare number
   * against a derived dimension where that value is written ({@link valueFaultOf}).
   */
  valueFault?: string;
}

/**
 * GATE (e): does this relation body compare a BARE number with an operand
 * whose dimension comes only from a derivation — or read an operand whose own
 * value does? The sentence it is refused with, or `undefined`.
 *
 * Gate (c) reads a dimensionless operand meeting a dimensioned one as the
 * declared-unit contract: the literal is in the feature's declared (or
 * storage) unit. A dimension that comes only from a derivation has no
 * declared unit to read it in. `attribute e = capacity / power` over 640 Wh
 * and 650 W is 3544.6 s on the solver lane, and `e >= 45.0` compared that with
 * 45 — proved — where an author who meant minutes would have `e <= 60.0`
 * refuted; fixed by an asserted equation instead, `e` was the raw quotient
 * 0.98 (hours) there, and `e <= 60.0` was proved. The validation surface
 * refused all of them. One rule now, here: the relation is REFUSED, with the
 * sentence {@link bareLiteralRefusal} composes, by `checkConstraints`, the
 * literal engine, the numeric surface and the SMT engine alike.
 *
 * Asked at every operator of the gate-(c) set — `==`, `!=`, the orderings,
 * `+` and `-`: one side dimensionless, the other dimensioned and reading a
 * derived operand ({@link derivedOperand}, kinded or not; a chain of
 * definitions is one). A `[unit]` literal is dimensioned, so `e >= 45.0 [min]`
 * is judged; a literal, kinded or not, keeps the contract.
 *
 * A feature chain that ends at a feature stating no value is read as nothing
 * here: the validation surface reads no such chain (its scope holds valued
 * features only), so it can meet no bare number there either — nor can a name
 * in `unreadNames`, which that surface reads no value for in the relation's
 * context (`unreadValuesOf` in ./evaluate-model). A chain in `chains` is the
 * exception: that surface reads the definition of the feature it ends at
 * there (`chainDefinition` of ./defining-equation), and judges it as it judges the
 * feature's own name.
 *
 * An author's relation body asks it, and so does a value — a feature's, or a
 * calculation's body: `m = e + 5.0` is 5.98 to the scalar scope and 3549.6 to
 * the solver, so it is neither solved nor axiomatised from. A binding states
 * that two values are one, and does not.
 */
export function derivedBareLiteral(
  model: Model,
  node: ExprNode,
  vars: ElementId[],
  nameToId: ReadonlyMap<string, ElementId>,
  markers: MarkerDimensions,
  memo: DerivationMemo,
  unreadNames: ReadonlySet<string> = NO_NAMES,
  chains: ReadonlySet<string> = NO_NAMES,
): string | undefined {
  const scale: ScaleMap = new Map();
  const facts = new Map<ElementId, OperandFacts>();
  for (const id of vars) {
    const s = storageScaleOf(model, id, memo);
    if (s) scale.set(id, s);
    const derived = derivedOperandOf(model, id, memo);
    const valueFault = valueFaultOf(model, id, memo);
    if (derived || valueFault) {
      facts.set(id, { ...(derived ? { derived } : {}), ...(valueFault ? { valueFault } : {}) });
    }
  }
  if (facts.size === 0) return undefined;
  const unread = (path: string): boolean => {
    if (unreadNames.has(path)) return true;
    if (!path.includes('.') || chains.has(path)) return false;
    const id = nameToId.get(path);
    const f = id !== undefined ? model.get(id) : undefined;
    // One released stated a value, and is of the kind it was.
    return f !== undefined && !hasStatedValue(model, f) && [f, ...redefinedClosure(model, f)].every((g) => g.attrs.released === undefined);
  };
  const dimensionOf = refDimensionIn(scale, nameToId, markers);
  return bareLiteralRefusal(
    node,
    (path) => (unread(path) ? DIMENSIONLESS : dimensionOf(path)),
    (path) => {
      if (markers.has(path) || unread(path)) return undefined;
      const id = nameToId.get(path);
      return id === undefined ? undefined : facts.get(id);
    },
  );
}

/**
 * Gate (e) over any reading of the names a body reads: `refDimension` is the
 * dimension a name carries, `operandOf` its {@link OperandFacts}. The solver
 * lane reads the names through a relation's scale map ({@link
 * derivedBareLiteral}); the validation surface through the features it binds
 * them to, which may be a specialiser standing for a measure — one rule over
 * one dimensional arithmetic either way.
 *
 * A bare number meeting a derived operand in the body is named first (the
 * first such operand, in source order); failing that, the first operand whose
 * own value has no magnitude, as `"m" cannot be derived: …` — the shape the
 * unit-aware evaluator gives a link of a chain that fails.
 */
export function bareLiteralRefusal(
  node: ExprNode,
  refDimension: (path: string) => Dimension,
  operandOf: (path: string) => OperandFacts | undefined,
): string | undefined {
  const found = faultIn(node, refDimension, (path) => operandOf(path)?.derived);
  if (found) {
    return derivedBareLiteralReason({
      ...found.operand,
      name: found.name,
      literal: firstNumericLiteral(node) ?? '45.0',
    });
  }
  for (const path of new Set(namesReadIn(node))) {
    const inner = operandOf(path)?.valueFault;
    if (inner) return `"${path}" cannot be derived: ${inner}`;
  }
  return undefined;
}

/**
 * Why a feature's own value has no magnitude any surface reads: its value
 * expression — or, for a feature that states none, the defining side of the
 * asserted equation that defines it — compares or adds a bare number with an
 * operand whose dimension only a derivation gives (gate (e) where the value
 * is written), or reads a feature whose value does. The sentence, or
 * `undefined`.
 *
 * `attribute m = e + 5.0` over a derived `e` (3544.6 s) is 5.98 to the scalar
 * scope, which reads `e` unit-blind as 0.98, and 3549.6 to the solver, which
 * reads it in SI: two magnitudes, and `m <= 10.0` was satisfied on the one
 * surface and violated on the other. Neither is the author's; a relation that
 * reads `m` is refused instead, on every surface, naming the operand inside.
 *
 * Only a derivation the unit-aware evaluator could not read for a bare number
 * meeting a dimension (`dimension`) is looked into, so a unitless model asks
 * nothing here. Settled once per {@link DerivationMemo}.
 */
export function valueFaultOf(model: Model, id: ElementId, memo: DerivationMemo): string | undefined {
  let settled = VALUE_FAULTS.get(memo);
  if (!settled) {
    settled = new Map();
    VALUE_FAULTS.set(memo, settled);
  }
  if (settled.has(id)) return settled.get(id) ?? undefined;
  // In flight: a value read back into itself is a loop, refused as one.
  settled.set(id, null);
  const found = valueFaultUncached(model, id, memo);
  settled.set(id, found ?? null);
  return found;
}

const VALUE_FAULTS = new WeakMap<DerivationMemo, Map<ElementId, string | null>>();

function valueFaultUncached(model: Model, id: ElementId, memo: DerivationMemo): string | undefined {
  const reading = operandDerivation(model, id, memo);
  if (reading?.derivation.reason !== 'dimension') return undefined;
  const value = valueBodyOf(model, id, reading.derivation);
  if (!value) return undefined;
  const mixed = value.markers.size > 0 ? undefined : mixedUnitsFault(value.node, (n) => storedAs(model, value.nameToId.get(n), n, memo));
  if (mixed !== undefined) return `in the value of \`${effectiveNameOf(model, model.require(id)) ?? id}\` ${mixed}`;
  const vars = relationVarsOf(value.node, value.nameToId);
  return derivedBareLiteral(model, value.node, vars, value.nameToId, value.markers, memo);
}

/**
 * The expression a feature's magnitude is derived from, with the names it
 * reads: its value expression in its owner's scope, or the defining side of
 * the asserted equation the derivation was read through, in the scope that
 * equation is written in.
 */
function valueBodyOf(
  model: Model,
  id: ElementId,
  derivation: FeatureDerivation | undefined,
): { node: ExprNode; nameToId: Map<string, ElementId>; markers: MarkerDimensions } | undefined {
  const el = model.get(id);
  if (!el) return undefined;
  const raw = statedValueOf(model, el);
  if (typeof raw === 'string') {
    const body = parseRelationBody(raw.trim());
    if (!body || (body.hadUnit && !body.resolved)) return undefined;
    const nameToId = mergedScope(model, el.ownerId ?? undefined, el.id, raw);
    return { node: body.node, nameToId, markers: body.literals };
  }
  const constraint = derivation?.definedBy !== undefined ? model.get(derivation.definedBy) : undefined;
  const side = constraint && el.declaredName ? definedSideOf(model, constraint, el.declaredName) : undefined;
  if (!constraint || !side) return undefined;
  return { node: side.node, nameToId: relationScope(model, constraint), markers: side.literals };
}

/**
 * The sentence a relation is refused with because an operand it reads has a
 * derivation the validation surface REFUSES — a dimension that disagrees with
 * the feature's type, a `[unit]` applied to a value that already carries a
 * dimension, offset arithmetic, definitions nested past the cap, or (for a
 * feature an equation defines) a loop — or `undefined`. The first such
 * operand, in source order, as the body names it.
 *
 * The validation surface refuses such a relation where it reads the operand:
 * the unit-aware evaluator answers the refusal for a value expression, and the
 * binding of a feature an equation defines carries it. The solver lane only
 * withheld SI scaling (gate (d)) and kept the relation in raw magnitudes, so
 * `e : Real = capacity / power` against `<= 60.0` was PROVED by the SMT
 * engine from 0.98 — and `e : DurationValue [min] = capacity / power`, whose
 * `[min]` meets a duration, was proved in minutes. It is refused there now,
 * with {@link refusalSentence}. A feature chain to a feature that states no
 * value, and a name in `unread`, are left alone: the validation surface reads
 * no definition there at all — except a chain in `chains`, whose definition
 * it reads where the chain ends (`chainDefinition` of ./defining-equation).
 *
 * A LOOP and a nest past the cap are no such refusal. They are limits of how
 * the validation surface reads one definition at a time, not faults in the
 * value, and the solver lane solves the system as a whole.
 */
export function operandRefusal(
  model: Model,
  node: ExprNode,
  nameToId: ReadonlyMap<string, ElementId>,
  markers: MarkerDimensions,
  memo: DerivationMemo,
  unread: ReadonlySet<string> = NO_NAMES,
  chains: ReadonlySet<string> = NO_NAMES,
): { reason: QReason; detail: string; byDefinition: boolean } | undefined {
  for (const path of new Set(namesReadIn(node))) {
    if (markers.has(path) || unread.has(path)) continue;
    const id = nameToId.get(path);
    if (id === undefined) continue;
    const reading = operandDerivation(model, id, memo);
    if (!reading || (reading.byDefinition && path.includes('.') && !chains.has(path))) continue;
    // A loop, and definitions nested past the cap, are limits of how the
    // validation surface reads ONE definition at a time — not a fault in the
    // value. The solver lane solves such a system as a whole (`mass == dry +
    // fuel` beside `fuel == mass * 0.2` is 125 and 25), and refusing every
    // relation over it left a unitless coupled system with no values at all.
    if (reading.derivation.reason === 'cycle' || reading.derivation.reason === 'depth') continue;
    const detail = refusalSentence(reading.derivation, path, reading.byDefinition);
    if (detail) return { reason: reading.derivation.reason!, detail, byDefinition: reading.byDefinition };
  }
  return undefined;
}

const NO_NAMES: ReadonlySet<string> = new Set();

/** What a qualified name stands for: the feature that states its value, and the number it states, as written. */
export interface StatedByName {
  id: ElementId;
  number: string;
}

/**
 * The value of a qualified name, `name` as {@link refText} keys it and read from `contextId` (PA4, decision 10): the `=` numeral
 * its feature states, the one value it has in every instance. `undefined` for a `default`, an expression or an enumeration
 * literal, which this tool reads by no qualified name. One a run or a proof released is a variable, read where `released` asks.
 */
export function statedByQualifiedName(model: Model, name: string, contextId?: ElementId, released = false): StatedByName | undefined {
  // The name as written where the relation is written: `Q::x` in package P is P's Q, by KerML's resolution.
  const hit = contextId != null ? resolveFullName(model, name, contextId) : model.resolveQualifiedName(name);
  if (!hit || hit.attrs.isLibrary === true || !isUsage(hit.eClass)) return undefined;
  const stated = [hit, ...redefinedClosure(model, hit)].find((g) => (g.attrs.value !== undefined && g.attrs.value !== null) || g.attrs.released !== undefined);
  if (!stated || stated.attrs.defaultValue === true || (stated.attrs.released !== undefined && !released)) return undefined;
  // A value that a binding contradicts is not read: the model states two (bare, the name has none either).
  if (statedAgainstBoundSomewhere(model, stated)) return undefined;
  const one = asOneNumber(stated); // not the sum a number of many digits is read as
  const [value, written] = stated.attrs.released === undefined ? [one.attrs.value, one.attrs.valueText] : [stated.attrs.released, stated.attrs.releasedText];
  const number = /^\s*(-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?)\s*$/.exec(typeof written === 'string' ? written : String(value))?.[1];
  return number === undefined ? undefined : { id: stated.id, number };
}

/**
 * The qualified names of a relation, each lowered to the numeral its feature states ({@link statedByQualifiedName}), so every
 * lane reads it alike (the check's scope, the solver's names, the SMT encoder's terms). Any other stays the ref it was — this
 * tool reads it nowhere, and the refusal names it.
 *
 * A numeral carries no unit, so a quantity is lowered only where it stands beside none but in SI ({@link besideNames}):
 * `P::x::m > y.m`, over 5000 [g] and 10 [kg], held as 5000 > 10. Any other such name is marked instead, and read as
 * the amount it states where the reader has a place for one ({@link lowerQualifiedBody}).
 *
 * `read` collects the names that are read, each with the feature that states its value. A proof reads those as variables, with the
 * unit each is in: a numeral would stay at the model's value where `--free` releases the feature, and no axiom would be read.
 */
export function lowerQualifiedLiterals(model: Model, node: ExprNode, contextId?: ElementId, read?: Map<string, ElementId>): ExprNode {
  const at = (n: ExprNode): ExprNode => lowerQualifiedLiterals(model, n, contextId, read);
  if (node.kind === 'binary' && LOGICAL.has(node.op)) return { ...node, left: at(node.left), right: at(node.right) };
  if (node.kind === 'unary' && node.op === 'not') return { ...node, operand: at(node.operand) };
  if (node.kind === 'if') return { ...node, cond: at(node.cond), then: at(node.then), else: at(node.else) };
  let quantity = false;
  const units = new Map<string, string>();
  const found = new Map<string, ElementId>();
  const lowered = mapExpr(node, (ref) => {
    if (ref.qualifier === undefined) return ref;
    const name = refText(ref);
    const stated = statedByQualifiedName(model, name, contextId, read !== undefined);
    if (stated === undefined) return ref;
    const unit = magnitudeUnitOf(model, stated.id);
    if (unit !== PURE) quantity = true;
    if (unit !== undefined) units.set(name, unit);
    found.set(name, stated.id);
    return { kind: 'num', value: Number(stated.number), ...(significantDigitsOf(stated.number) > DOUBLE_DIGITS ? { text: stated.number } : {}) };
  });
  const beside = quantity ? besideNames(model, node, units, contextId) : 'one';
  if (beside !== 'bare') for (const [name, id] of found) read?.set(name, id);
  if (beside === 'one' || (beside === 'apart' && read !== undefined)) return lowered;
  return mapExpr(node, (ref) => (found.has(refText(ref)) ? { ...ref, inUnit: beside } : ref));
}

/**
 * {@link lowerQualifiedLiterals} for a body its reader takes literals from: a name whose unit is not that of what stands beside
 * it is read as the amount its feature states, as if `60 [min]` was written in its place. Not one in a unit with an origin of
 * its own (°C), which is no factor to multiply by: it stays marked, and is refused.
 */
export function lowerQualifiedBody<B extends LoweredBody & { node: ExprNode }>(model: Model, body: B, contextId?: ElementId): B {
  const lowered = lowerQualifiedLiterals(model, body.node, contextId);
  if (!hasNameApart(lowered)) return { ...body, node: lowered };
  const literals = new Map(body.literals);
  let prefix = '__un';
  while (body.text.includes(prefix)) prefix += 'n';
  const node = mapExpr(lowered, (ref) => {
    const name = refText(ref);
    const stated = ref.inUnit === 'apart' ? statedByQualifiedName(model, name, contextId) : undefined;
    const amount = stated && amountOf(model, stated);
    if (amount === undefined) return ref;
    const marker = `${prefix}${literals.size}`;
    const below = amount.magnitude.startsWith('-');
    literals.set(marker, below ? { ...amount, si: -amount.si, magnitude: amount.magnitude.slice(1) } : amount);
    const it: ExprNode = { kind: 'ref', path: [marker] };
    return below ? { kind: 'unary', op: '-', operand: it } : it;
  });
  return { ...body, node, literals, hadUnit: true };
}

/** Does `node` read a qualified name that is in another unit than what stands beside it? */
export function hasNameApart(node: ExprNode): boolean {
  let apart = false;
  mapExpr(node, (ref) => {
    apart ||= ref.inUnit === 'apart';
    return ref;
  });
  return apart;
}

/** The amount a feature states, as a literal with its unit; `undefined` where that is not known, or no factor of SI. */
function amountOf(model: Model, { id, number }: StatedByName): LoweredLiteral | undefined {
  const { unit, kindDimension } = declaredFacetsOf(model, id);
  const u = unit === undefined ? undefined : resolveUnit(unit);
  if (unit !== undefined && (u === undefined || u.offsetSI)) return undefined;
  const dimension = u?.dimension ?? kindDimension;
  if (dimension === undefined) return undefined;
  const factor = u?.factorToSI ?? 1;
  return { si: Number(number) * factor, dimension, magnitude: number, unit: unit ?? siSymbolOf(dimension) ?? dimToString(dimension), factor, ...(u?.factorTerms === undefined ? {} : { factorTerms: u.factorTerms }) };
}

const LOGICAL: ReadonlySet<string> = new Set(['and', 'or', 'xor', 'implies']);

/** The unit key of a pure number, for {@link magnitudeUnitOf}. */
const PURE = '';

/** What the stored magnitude of feature `id` counts: a key equal for equal units, or `undefined` where it is not known. */
function magnitudeUnitOf(model: Model, id: ElementId): string | undefined {
  const facets = declaredFacetsOf(model, id);
  if (facets.unit !== undefined) {
    const u = resolveUnit(facets.unit);
    return u && `${dimToString(u.dimension)} ${u.factorToSI} ${u.offsetSI ?? 0}`;
  }
  if (facets.kindDimension !== undefined) return dimEqual(facets.kindDimension, DIMENSIONLESS) ? PURE : `${dimToString(facets.kindDimension)} 1 0`;
  // An expression with neither declared may still derive to a quantity.
  return typeof model.get(id)?.attrs.value === 'string' ? undefined : PURE;
}

/**
 * What stands beside the qualified names of `node`, for the names to be read as numerals (`one`): each other, in one unit, and bare
 * numbers that can be in it too, added, compared, scaled by a number, or in a ratio of two; another quantity too, where that unit is
 * the coherent one of SI. A bare number that says no unit where it would have to is `bare`, and anything else `apart`.
 * `units` holds what the qualified names count.
 */
function besideNames(model: Model, node: ExprNode, units: ReadonlyMap<string, string>, contextId: ElementId | undefined): 'one' | 'bare' | 'apart' {
  const names = contextId === undefined ? undefined : sharedDefinitions(model).scope(contextId, 'all');
  let one: string | undefined;
  /** `num`: a bare number; 0: a pure one; 1: a quantity in the unit `one`; `undefined`: neither can be said. */
  type Degree = 'num' | 0 | 1 | undefined;
  let bare = false;
  let others = false;
  const degree = (n: ExprNode): Degree => {
    if (n.kind === 'num') return 'num';
    if (n.kind === 'unary') return degree(n.operand);
    if (n.kind === 'ref') {
      const id = n.qualifier === undefined ? names?.get(refText(n)) : undefined;
      const unit = n.qualifier !== undefined ? units.get(refText(n)) : id === undefined ? undefined : magnitudeUnitOf(model, id);
      if (unit === undefined || unit === PURE) return unit === undefined ? undefined : 0;
      if (n.qualifier === undefined) others = true;
      one ??= unit;
      return unit === one ? 1 : undefined;
    }
    if (n.kind !== 'binary') return undefined;
    const l = degree(n.left);
    const r = degree(n.right);
    if (l === undefined || r === undefined) return undefined;
    if (n.op === '*') return l === 1 && r === 1 ? undefined : l === 1 || r === 1 ? 1 : l === 0 || r === 0 ? 0 : 'num';
    if (n.op === '/') return r !== 1 ? l : l === 1 ? 0 : undefined;
    if (n.op === '^') return l === 1 || r === 1 ? undefined : l;
    const number = l === 'num' ? n.left : r === 'num' ? n.right : undefined;
    if ((l === 1 || r === 1) && number !== undefined && !(number.kind === 'num' && number.value === 0)) bare = true;
    return l === 'num' ? r : r === 'num' || l === r ? l : undefined;
  };
  const known = degree(node) !== undefined;
  const coherent = one === undefined || one.endsWith(' 1 0');
  // A bare number beside a quantity is read where that is in coherent SI ({@link mixedUnitsFault}).
  if (bare && !coherent) return 'bare';
  return known && (coherent || !others) ? 'one' : 'apart';
}

/** Every name an expression reads, in source order (repeats included). */
export function namesReadIn(node: ExprNode): string[] {
  switch (node.kind) {
    case 'ref':
      return [refText(node)];
    case 'unary':
      return namesReadIn(node.operand);
    case 'binary':
      return [...namesReadIn(node.left), ...namesReadIn(node.right)];
    case 'if':
      return [...namesReadIn(node.cond), ...namesReadIn(node.then), ...namesReadIn(node.else)];
    default:
      return [];
  }
}

/** A derived operand, and the name the body reads it by. */
interface DerivedRead {
  name: string;
  operand: DerivedOperand;
}

function faultIn(
  node: ExprNode,
  refDimension: (path: string) => Dimension,
  derivedOf: (path: string) => DerivedOperand | undefined,
): DerivedRead | undefined {
  switch (node.kind) {
    case 'unary':
      return faultIn(node.operand, refDimension, derivedOf);
    case 'if':
      return (
        faultIn(node.cond, refDimension, derivedOf) ??
        faultIn(node.then, refDimension, derivedOf) ??
        faultIn(node.else, refDimension, derivedOf)
      );
    case 'binary': {
      if (DIMENSION_SENSITIVE.has(node.op)) {
        const l = dimensionUnder(node.left, refDimension);
        const r = dimensionUnder(node.right, refDimension);
        if (l !== INDETERMINATE && r !== INDETERMINATE) {
          const bareLeft = dimEqual(l, DIMENSIONLESS);
          if (bareLeft !== dimEqual(r, DIMENSIONLESS)) {
            const found = derivedReadIn(bareLeft ? node.right : node.left, derivedOf);
            if (found) return found;
          }
        }
      }
      return faultIn(node.left, refDimension, derivedOf) ?? faultIn(node.right, refDimension, derivedOf);
    }
    default:
      return undefined;
  }
}

/** The first derived operand an expression reads, in source order. */
function derivedReadIn(
  node: ExprNode,
  derivedOf: (path: string) => DerivedOperand | undefined,
): DerivedRead | undefined {
  switch (node.kind) {
    case 'ref': {
      const name = refKey(node);
      const operand = derivedOf(name);
      return operand ? { name, operand } : undefined;
    }
    case 'unary':
      return derivedReadIn(node.operand, derivedOf);
    case 'binary':
      return derivedReadIn(node.left, derivedOf) ?? derivedReadIn(node.right, derivedOf);
    case 'if':
      return (
        derivedReadIn(node.cond, derivedOf) ??
        derivedReadIn(node.then, derivedOf) ??
        derivedReadIn(node.else, derivedOf)
      );
    default:
      return undefined;
  }
}

/**
 * The sentence gate (e) refuses with, without the "Could not evaluate: " the
 * validation surface puts before it. The repair depends on what the operand
 * claims: a TYPED one is compared against a unit literal of its dimension
 * (the example uses the body's own literal with the registry's units of the
 * dimension, `45.0 [s]` or `45.0 [min]`); an UNTYPED one (`r2 = mtow / 25.0`)
 * is usually meant as a ratio whose inlined constant lost its unit, so the
 * honest repair is `mtow / 25.0 [kg]`, not a mass literal on the other side.
 */
export function derivedBareLiteralReason(f: DerivedBareLiteral): string {
  const d = f.dimension;
  const units = unitsOfDimension(d);
  const examples = units.map((u) => `\`${f.literal} [${u}]\``).join(' or ');
  const head =
    `"${f.name}" is derived from dimensioned quantities (${dimToString(d)}) and cannot be ` +
    'compared as a bare number; ';
  if (f.typeName === undefined) {
    return (
      head +
      'if it is meant as a pure ratio, give the inlined constant its unit so the dimensions cancel ' +
      `(\`… / 25.0 [${units[0]}]\`); otherwise type it by the ISQ kind of dimension ${dimToString(d)} ` +
      `and compare against a unit literal, e.g. ${examples}`
    );
  }
  return head + `compare against a unit literal of dimension ${dimToString(d)}, e.g. ${examples}`;
}

/** The first numeric literal in an expression tree, rendered as written-ish. */
function firstNumericLiteral(node: ExprNode): string | undefined {
  switch (node.kind) {
    case 'num':
      return Number.isInteger(node.value) ? `${node.value}.0` : String(node.value);
    case 'unary':
      return firstNumericLiteral(node.operand);
    case 'binary':
      return firstNumericLiteral(node.left) ?? firstNumericLiteral(node.right);
    case 'if':
      return firstNumericLiteral(node.cond) ?? firstNumericLiteral(node.then) ?? firstNumericLiteral(node.else);
    default:
      return undefined;
  }
}

/**
 * Up to three registry unit symbols of a dimension, the coherent SI one first
 * (`s`, `min`, `h` for T; `kg`, `g`, `lb` for M), offset scales excluded; `unit`
 * when the registry has none.
 */
export function unitsOfDimension(d: Dimension): string[] {
  const all = UNIT_REGISTRY.filter((x) => !x.offsetSI && dimEqual(x.dimension, d));
  const coherent = all.filter((x) => x.factorToSI === 1);
  const others = all.filter((x) => x.factorToSI !== 1);
  const symbols = [...coherent, ...others].map((x) => x.symbol);
  const unique = symbols.filter((s, i) => symbols.indexOf(s) === i).slice(0, 3);
  return unique.length > 0 ? unique : ['unit'];
}

/**
 * A dimension no dimensional arithmetic can pin down — either because two
 * operands that must match do not (the gate-(c) refusal), or because the
 * expression shape says nothing about dimensions (a variable exponent). Both
 * are refusals: scaling past either publishes a confident SI number for a
 * question the unit-aware evaluator declines to answer.
 */
export const INDETERMINATE = 'indeterminate';
export type OperandDimension = Dimension | typeof INDETERMINATE;

/**
 * The dimension an expression carries under a relation's scale map, or
 * {@link INDETERMINATE}. This IS gate (c): the mismatch cases return
 * `INDETERMINATE` and propagate it to the root, so `scaleOfRelation` refuses
 * the whole relation.
 *
 * An unresolved name reads as dimensionless — it makes the relation's residual
 * `undefined` anyway, so it can only ever cost a scaling, never buy a wrong one.
 */
export function nodeDimension(
  node: ExprNode,
  scale: ScaleMap,
  nameToId: Map<string, ElementId>,
  markers: MarkerDimensions,
): OperandDimension {
  return dimensionUnder(node, refDimensionIn(scale, nameToId, markers));
}

/** The dimension each name of a relation reads carries under its scale map: {@link nodeDimension}'s reading of a `ref`. */
function refDimensionIn(
  scale: ScaleMap,
  nameToId: ReadonlyMap<string, ElementId>,
  markers: MarkerDimensions,
): (path: string) => Dimension {
  return (path) => {
    const lowered = markers.get(path);
    if (lowered) return lowered.dimension; // a lowered `[unit]` literal
    const id = nameToId.get(path);
    if (id === undefined) return DIMENSIONLESS;
    return scale.get(id)?.dimension ?? DIMENSIONLESS;
  };
}

/**
 * {@link nodeDimension} over any reading of the names an expression reads —
 * so gate (e) asks one dimensional arithmetic whichever surface supplies the
 * names ({@link bareLiteralRefusal}).
 */
function dimensionUnder(node: ExprNode, refDimension: (path: string) => Dimension): OperandDimension {
  switch (node.kind) {
    case 'ref':
      return refDimension(refKey(node));
    case 'unary': {
      const inner = dimensionUnder(node.operand, refDimension);
      // `not` yields a truth value — but of an operand that may itself be
      // the mismatch: `not (limit == 500.0)` over `limit [g] = 500.0` is the
      // declared-unit contract inside, and scaling it read 0.5 kg against 500
      // and PROVED what the validation surface finds violated.
      if (node.op === 'not') return inner === INDETERMINATE ? INDETERMINATE : DIMENSIONLESS;
      return inner;
    }
    case 'binary':
      return binaryDimension(node, refDimension);
    case 'if': {
      const c = dimensionUnder(node.cond, refDimension);
      const t = dimensionUnder(node.then, refDimension);
      const e = dimensionUnder(node.else, refDimension);
      if (c === INDETERMINATE || t === INDETERMINATE || e === INDETERMINATE) return INDETERMINATE;
      return dimEqual(t, e) ? t : INDETERMINATE;
    }
    default:
      return DIMENSIONLESS; // a numeric/boolean/string/null literal
  }
}

/** {@link nodeDimension} for a binary node — where the gate-(c) set is applied. */
function binaryDimension(
  node: Extract<ExprNode, { kind: 'binary' }>,
  refDimension: (path: string) => Dimension,
): OperandDimension {
  const l = dimensionUnder(node.left, refDimension);
  const r = dimensionUnder(node.right, refDimension);
  if (l === INDETERMINATE || r === INDETERMINATE) return INDETERMINATE;
  switch (node.op) {
    case '*':
      return multiplyDim(l, r);
    case '/':
      return divideDim(l, r);
    case '%':
      return l; // a remainder keeps the dividend's dimension
    case '^': {
      // Only a literal exponent has a dimensional meaning; a variable one is
      // knowable only at a value, which is not what a gate may depend on.
      const k = literalExponent(node.right);
      if (k !== undefined) return powDim(l, k);
      return dimEqual(l, DIMENSIONLESS) ? DIMENSIONLESS : INDETERMINATE;
    }
    case 'and':
    case 'or':
    case 'xor':
    case 'implies':
      return DIMENSIONLESS;
    default:
      // The gate-(c) set: the two operands must carry the SAME dimension.
      // A comparison yields a truth value (dimensionless); `+`/`-` yield the
      // shared dimension of their operands.
      if (!DIMENSION_SENSITIVE.has(node.op)) return DIMENSIONLESS;
      if (!dimEqual(l, r)) return INDETERMINATE;
      return node.op === '+' || node.op === '-' ? l : DIMENSIONLESS;
  }
}

/* ───────────────────── `[unit]` literals in a body ───────────────────── */

// The lowering lives in ./unit-literals, which imports nothing of this module,
// so the defining-equation reader can parse a body the way every relation is
// parsed without an import cycle. Re-exported here, where its callers find it.
export {
  NO_MARKERS,
  lowerUnitLiterals,
  parseRelationBody,
  substituteLiterals,
  withValueUnit,
  type LoweredBody,
  type LoweredLiteral,
} from './unit-literals';

/**
 * The variables of one relation body: the feature ids its expression actually
 * REFERENCES, resolved through `nameToId`, in first-seen order.
 *
 * This is the third argument of {@link relationRefused} and {@link
 * scaleOfRelation}, and it is lifted with them because the gates are not
 * indifferent to how it is built. Gates (a) and (d) of {@link scaleOfRelation}
 * iterate over it, so a caller that passed the whole SCOPE instead — every id
 * `nameToId` can reach, siblings the relation never names included — would let
 * an unrelated `weird : Real = 3 [furlong]` refuse a scale the numeric surface
 * grants. `relationInequality` would then read `body.hadUnit && !scale` and
 * drop the relation, so the second engine would report not-encodable exactly
 * where the numeric surface encodes: the two-engine divergence §5's
 * differential gate exists to catch, arrived at through the argument rather
 * than through the gate.
 *
 * So the construction is published with the gates it feeds, and both surfaces
 * of {@link ./solver} call it rather than keeping a private copy.
 */
export function relationVarsOf(node: ExprNode, nameToId: ReadonlyMap<string, ElementId>): ElementId[] {
  const out = new Set<ElementId>();
  collectVarIds(node, nameToId, out);
  return [...out];
}

/** Collect the feature ids referenced by an expression, via `nameToId`. */
function collectVarIds(node: ExprNode, nameToId: ReadonlyMap<string, ElementId>, out: Set<ElementId>): void {
  switch (node.kind) {
    case 'ref': {
      const id = nameToId.get(refKey(node));
      if (id !== undefined) out.add(id);
      return;
    }
    case 'unary':
      collectVarIds(node.operand, nameToId, out);
      return;
    case 'binary':
      collectVarIds(node.left, nameToId, out);
      collectVarIds(node.right, nameToId, out);
      return;
    case 'if':
      collectVarIds(node.cond, nameToId, out);
      collectVarIds(node.then, nameToId, out);
      collectVarIds(node.else, nameToId, out);
      return;
    default:
      return;
  }
}

/**
 * The sentence an assert typed by a constraint definition files as its own row, on every surface (A4): one that
 * writes no body of its own (`assert constraint e : Eq { in a = L; }`, `assert constraint ea :> e0;` over `e0 :
 * Eq`) asserts its definition's body with the values it gives the parameters, and this tool does not read that body
 * so. It filed no row at all: an assert no surface mentioned, beside which literal and SMT read `Z <= 10.0` T over `in
 * a = Z`, `Z = 3.0`, where `a == 50.0` contradicts Z. Its own row abstains now (`unread-definition`), on the check and
 * the numeric surface; as a refused axiom it makes the literal and SMT engines abstain as for any assert they cannot
 * read. What it names gives way as before ({@link typedAssertHolding}). `undefined` for any other element:
 * one with a body of its own is read as written, and one whose types state no body asserts nothing this tool sees.
 *
 * A PLAIN `constraint nl : Newton { in f = force; … }` (no clause role) states the same body with the same parameter
 * values, and filed no row either, so a violated `nl` was silent (a5 S4). It files its own row now, a check this tool
 * does not make: only where a constraint DEFINITION supplies the body, since one that subsets a constraint usage with a
 * body of its own (`constraint c2 :> c1`) is the relation c1's own row already judges. A `require` or `assume` clause
 * typed so files nothing yet.
 */
export function typedAssertRefusal(model: Model, el: ElementRecord): string | undefined {
  return unreadTypedBodySentence(model, el);
}

/** Name→id scope for a relation: its owner (subject) merged with itself. */
export function relationScope(model: Model, el: ElementRecord): Map<string, ElementId> {
  // The text the relation is written in (a constraint's expression, a feature's stated value): the names the scope is asked for.
  const parts = [el.attrs.expression, el.attrs.value].filter((t): t is string => typeof t === 'string');
  return mergedScope(model, el.ownerId ?? undefined, el.id, parts.length > 0 ? parts.join(' ') : undefined);
}

/**
 * `mergeMaps(idScopeFor(model, outer), idScopeFor(model, inner))` — the outer
 * context's names, then the inner's it does not answer, in that order — built
 * as ONE fresh map: copying both shared scopes first and merging the copies
 * was three copies of a scope per relation (5.8 million entries for a model
 * of 600 bindings). No `outer` reads the inner scope alone. The caller may
 * change the map.
 */
export function mergedScope(
  model: Model,
  outer: ElementId | undefined,
  inner: ElementId,
  text?: string,
  /** The element the text is written in, where that is not `outer`: a value a definition states, read in a part of it. */
  writtenIn?: ElementId,
): Map<string, ElementId> {
  const definitions = sharedDefinitions(model);
  const out = outer !== undefined ? new Map(definitions.scope(outer, 'all')) : new Map<string, ElementId>();
  // A body that was put in is written in the names of the owner: a parameter is none of them ({@link ./constraint-bodies}).
  const itself = model.get(inner)?.attrs.bodyPutIn !== true || outer === undefined;
  if (itself) for (const [k, v] of definitions.scope(inner, 'all')) if (!out.has(k)) out.set(k, v);
  if (outer === undefined || text === undefined) return out;
  const lexical = lexicalPaths(model, definitions, outer, text, writtenIn);
  if (lexical.size === 0) return out;
  const heads = itself ? headsOf(definitions, inner) : new Set<string>();
  for (const [k, v] of lexical) if (!heads.has(headOf(k)) && !out.has(k)) out.set(k, v.id);
  return out;
}

function headOf(name: string): string {
  const dot = name.indexOf('.');
  return dot < 0 ? name : name.slice(0, dot);
}

type Definitions = ReturnType<typeof sharedDefinitions>;

/** The first segments of the names `id`'s scope answers, by scope builder (a model revision builds a fresh one). */
const HEADS = new WeakMap<object, Map<ElementId, ReadonlySet<string>>>();
function headsOf(definitions: Definitions, id: ElementId): ReadonlySet<string> {
  let byId = HEADS.get(definitions);
  if (!byId) HEADS.set(definitions, (byId = new Map()));
  let heads = byId.get(id);
  if (!heads) {
    heads = new Set<string>();
    for (const k of definitions.scope(id, 'all').keys()) (heads as Set<string>).add(headOf(k));
    byId.set(id, heads);
  }
  return heads;
}

/** A package's dotted names by first segment, by scope builder: built once, so a body names its heads, not the package's scope. */
const DOTTED = new WeakMap<object, Map<ElementId, ReadonlyMap<string, [string, ElementId][]>>>();
function dottedOf(definitions: Definitions, pkg: ElementId): ReadonlyMap<string, [string, ElementId][]> {
  let byPkg = DOTTED.get(definitions);
  if (!byPkg) DOTTED.set(definitions, (byPkg = new Map()));
  let index = byPkg.get(pkg);
  if (!index) {
    const built = new Map<string, [string, ElementId][]>();
    for (const [k, id] of definitions.scope(pkg, 'all')) {
      if (!k.includes('.')) continue;
      const head = headOf(k);
      const at = built.get(head);
      if (at) at.push([k, id]);
      else built.set(head, [[k, id]]);
    }
    byPkg.set(pkg, (index = built));
  }
  return index;
}

/**
 * The dotted names a body in `outer` reads through the packages that enclose
 * `outer` (KerML name resolution: an inner namespace first, then each
 * enclosing one), with the package each is read in: `q2.p.x` in q1's body,
 * where q2 is q1's sibling in the package. Only a DOTTED name, whose first
 * segment no nearer scope answers — `outer`'s own, then each owner's on the
 * way up, an enclosing usage's included, nor an import or an alias there — so
 * a name of the body's own or its owner's shadows it, and a bare name reads as
 * it did. Only a PACKAGE's: its
 * usage's feature is one feature wherever it is read, where an enclosing
 * usage's may be another in each instance of it. A path no package answers
 * stays unresolved (`unresolved-name`), and so does one whose value an
 * instance on the path changes. Only the names whose first segment the body's
 * `text` mentions are looked at: a package of a thousand usages is not walked
 * for a body that names none of them.
 */
function lexicalPaths(
  model: Model,
  definitions: Definitions,
  outer: ElementId,
  text: string,
  writtenIn?: ElementId,
): ReadonlyMap<string, { id: ElementId; at: ElementId }> {
  const out = new Map<string, { id: ElementId; at: ElementId }>();
  const near: ReadonlySet<string>[] = [headsOf(definitions, outer)];
  const seen = new Set<ElementId>([outer]);
  for (let o = model.get(outer)?.ownerId ?? undefined; o != null && !seen.has(o); o = model.get(o)?.ownerId ?? undefined) {
    seen.add(o);
    const kind = model.get(o)?.eClass;
    if (kind === 'Package' || kind === 'LibraryPackage' || soleInstance(model, definitions, o)) {
      const denoted = definitions.denote(o);
      for (const [head, entries] of dottedOf(definitions, o)) {
        if (!text.includes(head) || near.some((h) => h.has(head))) continue;
        // An import or an alias nearer than `o` may give the name and is no feature there: what the loader takes it for decides.
        const its = definitions.scope(o, 'all').get(head);
        const by = its === undefined ? undefined : writtenIn === undefined || writtenIn === outer ? isMeantElsewhere(model, outer, head, o, its) : isGivenNearer(model, writtenIn, head, o, its, true) ? writtenIn : undefined;
        if (by !== undefined) {
          // Written elsewhere, it is what it is there: read on from that place, where a package there has it.
          if (by !== outer) for (const [k, v] of lexicalPaths(model, definitions, by, text)) if (headOf(k) === head && !out.has(k)) out.set(k, v);
          continue;
        }
        for (const [k, id] of entries) {
          if (out.has(k)) continue;
          // Only a path whose value is its feature's own (the symbol every engine reads it by): one an instance
          // reads otherwise (P's `m2 = 10.0 - load` read as `p.m2`, in a p whose `:>> load` changes it) is read
          // by an instance symbol the relation's own reading does not key, so it stays unresolved.
          const d = denoted.get(k);
          if (d === undefined || definitions.symbolOf(d) !== definitions.qualifiedNameOf(id)) continue;
          out.set(k, { id, at: o });
        }
      }
    }
    near.push(headsOf(definitions, o));
  }
  return out;
}

/**
 * Is `o` a usage that is ONE instance — so a feature below it is one feature wherever it is read? Every owner from `o`
 * up to the package is a usage (no definition, whose usages are read in each instance of it) of multiplicity one, and
 * nothing specialises it or any of those owners (a specialiser may redefine what is below it). An enclosing usage that
 * is not one is left to the per-instance reading, as before.
 */
function soleInstance(model: Model, definitions: Definitions, o: ElementId): boolean {
  const seen = new Set<ElementId>();
  for (let x = model.get(o); x && !seen.has(x.id); x = x.ownerId != null ? model.get(x.ownerId) : undefined) {
    seen.add(x.id);
    if (x.eClass === 'Package' || x.eClass === 'LibraryPackage') return true;
    if (!isUsage(x.eClass) || x.attrs.isLibrary === true || x.attrs.isRef === true || x.attrs.implicit === true) return false;
    const m = x.attrs.multiplicity;
    if (m !== undefined && m !== null && String(m).trim() !== '' && String(m).trim() !== '1' && String(m).trim() !== '1..1') return false;
    // That it is asked of each part of a type is no statement of the model: as it is written, it is read as before ({@link ./asked-of}).
    if (definitions.specialisersOf(x.id).some((s) => s.attrs.ofEvery !== true)) return false;
  }
  return false;
}

/**
 * The package a dotted `name` read in `contextId` resolves through
 * ({@link lexicalPaths}) — where the context's own scope has no feature by the
 * name's first segment — or `undefined`. The check reads the name there. Read in the instance `inst`, a name of a requirement
 * around is no other instance's: `q.y` asked of the c of m is that one's y, and never what r's own q has by its type.
 */
export function lexicalPackageOf(model: Model, contextId: ElementId, name: string, inst?: string): ElementId | undefined {
  if (!name.includes('.')) return undefined;
  const definitions = sharedDefinitions(model);
  const at = lexicalPaths(model, definitions, contextId, name).get(name)?.at;
  if (at === undefined || inst === undefined || model.get(at)?.eClass.endsWith('Package') === true) return at;
  const own = definitions.instanceNameOf(at);
  return inst === own || inst.startsWith(`${own}::`) ? at : undefined;
}

/**
 * Build a name → feature-id resolver rooted at `contextId`, mirroring
 * {@link scopeFor} but mapping to ids: every feature reachable from the
 * context under its dotted chain, and under its bare name by the rule of the
 * one walk every scope shares ({@link DefiningEquations.scope}) — the scalar
 * and quantity scopes walk the same features and differ only in mapping a
 * name whose value they do not read. A fresh map: the caller may change it.
 */
export function idScopeFor(model: Model, contextId: ElementId): Map<string, ElementId> {
  return new Map(sharedDefinitions(model).scope(contextId, 'all'));
}

/** Merge id-scope maps; earlier maps win on key collisions. */
export function mergeMaps(...maps: Map<string, ElementId>[]): Map<string, ElementId> {
  const out = new Map<string, ElementId>();
  for (const m of maps) for (const [k, v] of m) if (!out.has(k)) out.set(k, v);
  return out;
}
