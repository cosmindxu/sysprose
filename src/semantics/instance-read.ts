/**
 * Reading a value in one instance of a configuration: a dotted path walked through the instances it names (each step
 * the feature the instance has — its own redefinition first, then the nearest inherited one — a variation read as the
 * variant the configuration selects), the value a number or a derivation over the instance's own features, converted
 * into the unit asked for. A value written with `=` binds the feature in every instance (KerML 8.3.4.10.2): another
 * value redefining it is a contradiction, refused with a sentence naming both. Shared by `links --budget` and the
 * per-configuration evaluation of `variability`.
 */

import { isUsage, type ElementRecord, type Model } from '@core/index';
import { endUnread } from './connected-ends';
import { defaultGivesWay, defaultGivesWayIn, sharedDefinitions, statedAgainstBoundSomewhere } from './defining-equation';
import { evaluateFeatureValue } from './evaluate-model';
import { divideRationals, evaluateDecided, siRational, statedRational, type Rational } from './exact';
import { evaluate, parseExpr, type ExprNode } from './expr';
import { effectiveFeatures, namedByVariant, ownFeatures, redefinedClosure } from './inheritance';
import { DIMENSIONLESS, dimEqual, divideDim, multiplyDim, resolveUnit, type Dimension } from './units';
import { parseRelationBody, substituteLiterals } from './unit-literals';
import { declaredFacetsOf } from './units-eval';

function q(model: Model, id: string): string {
  return model.qualifiedName(id) || id;
}

function cellText(raw: unknown): string | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  if (typeof raw !== 'string') return undefined;
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) return raw.slice(1, -1);
  return raw;
}

function numericLiteral(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  const text = cellText(value)?.trim() ?? '';
  if (text === '' || !Number.isFinite(Number(text))) return undefined;
  return Number(text);
}

/** A feature's name, or the name of the nearest feature it redefines when it has none of its own. */
export function nameOf(model: Model, f: ElementRecord): string | undefined {
  if (f.declaredName) return f.declaredName;
  for (const g of redefinedClosure(model, f)) if (g.declaredName) return g.declaredName;
  return undefined;
}

/**
 * The feature named `name` that `inst` has: its own, else the nearest one it inherits (a redefinition masks); of a variant
 * that names a part declared elsewhere, what it does not say itself is what that part has.
 */
export function featureIn(model: Model, inst: ElementRecord, name: string): ElementRecord | undefined {
  const [named] = namedByVariant(model, inst);
  if (named !== undefined) return ownFeatures(model, inst.id).find((f) => nameOf(model, f) === name) ?? featureIn(model, named, name);
  return effectiveFeatures(model, inst.id).find((f) => nameOf(model, f) === name);
}

/** A variation usage is, in the configuration, the variant selected for it; unknown when none or several are. */
export function asSelected(model: Model, u: ElementRecord, kept: ReadonlySet<string>): ElementRecord | undefined {
  // The variations it is: itself as a variation usage, or a variation definition typing it.
  const sources = [
    ...(u.attrs.isVariation === true && isUsage(u.eClass) ? [u] : []),
    ...model.typesOf(u.id).filter((t) => t.attrs.isVariation === true && t.eClass.endsWith('Definition')),
  ];
  if (sources.length === 0) return u;
  if (sources.length > 1) return undefined;
  const variants = model.children(sources[0]!.id).filter((v) => v.attrs.isVariant === true);
  const sel = variants.filter((v) => kept.has(v.id));
  if (sel.length !== 1) return undefined;
  // `variant xa;` with nothing of its own is the part `xa`.
  const [named] = namedByVariant(model, sel[0]!);
  return named !== undefined && ownFeatures(model, sel[0]!.id).length === 0 ? named : sel[0];
}

/**
 * The variant that the redefinition `f` of a variation says it is (`part :>> eng = eng::big;`), where the configuration selects that
 * one and the text says no more of it: one that states something of its own there is not the variant as it is declared.
 */
function selectedByValue(model: Model, f: ElementRecord, kept: ReadonlySet<string>): ElementRecord | undefined {
  if (kept.size === 0 || typeof f.attrs.value !== 'string' || f.attrs.defaultValue === true || f.attrs.initialValue === true) return undefined;
  const line = [f, ...redefinedClosure(model, f)];
  const itself = line.findIndex((g) => g.attrs.isVariation === true);
  const at = itself >= 0 ? itself : line.length - 1;
  if (at < 1 || line.slice(0, at).some((g) => ownFeatures(model, g.id).length > 0)) return undefined;
  const variant = asSelected(model, line[at]!, kept);
  const named = f.attrs.value.split('::').pop()!.trim();
  return variant !== undefined && variant.id !== line[at]!.id && (variant.declaredName ?? named) === named ? variant : undefined;
}

/**
 * A value read, with the unit its number is in when it is a quantity. A derivation over quantities whose dimension
 * no operand's unit carries is given in SI with its `dim` and no `unit`; a derivation over plain numbers has neither.
 * So is a number stated without a unit on a feature of a quantity kind (`mass : MassValue = 5` is 5 kg).
 * `written` is a stated number as its author wrote it, which a bare number beside it is read with; a quantity without one is derived,
 * and has the `exact` number its value rounds, in the same unit, where the derivation gives one.
 */
export type InstanceRead = { value: number | boolean; unit?: string; dim?: Dimension; written?: { value: number; unit?: string; text?: string }; exact?: Rational } | { refusal: string; /** The model contradicts itself there, so no instance has a value. */ contradicts?: true } | undefined;

/** The dimension of an expression whose names have the dimensions `dims`, or `null` where two that must agree do not. */
export function dimensionOf(node: ExprNode, dims: ReadonlyMap<string, Dimension>): Dimension | null {
  switch (node.kind) {
    case 'num':
    case 'bool':
      return DIMENSIONLESS;
    case 'ref':
      return dims.get(node.path.join('.')) ?? null;
    case 'unary':
      return dimensionOf(node.operand, dims);
    case 'if': {
      const a = dimensionOf(node.then, dims);
      const b = dimensionOf(node.else, dims);
      return a !== null && b !== null && dimEqual(a, b) && dimensionOf(node.cond, dims) !== null ? a : null;
    }
    case 'binary': {
      const a = dimensionOf(node.left, dims);
      const b = dimensionOf(node.right, dims);
      if (a === null || b === null) return null;
      switch (node.op) {
        case '*':
          return multiplyDim(a, b);
        case '/':
          return divideDim(a, b);
        case '+':
        case '-':
        case '%':
          return dimEqual(a, b) ? a : null;
        case '<': case '<=': case '>': case '>=': case '==': case '!=': case '=':
          return dimEqual(a, b) ? DIMENSIONLESS : null;
        default:
          return dimEqual(a, DIMENSIONLESS) && dimEqual(b, DIMENSIONLESS) ? DIMENSIONLESS : null;
      }
    }
    default:
      return null;
  }
}

/**
 * The value the dotted `segs` has, read from `inst` in the current configuration: each step the feature of that name
 * the instance has (its own redefinition first, then the nearest inherited one), a variation read as its selected
 * variant; the value in `unit` (the unit the read feature is declared in).
 */
export function readPath(model: Model, inst: ElementRecord, segs: readonly string[], unit: string, kept: ReadonlySet<string>, depth = 0): InstanceRead {
  if (depth > 24) return undefined;
  let cur = inst;
  for (let i = 0; i < segs.length; i++) {
    const f = featureIn(model, cur, segs[i]!);
    if (f === undefined) return undefined;
    const g = selectedByValue(model, f, kept) ?? asSelected(model, f, kept);
    if (g === undefined) return undefined;
    if (i === segs.length - 1) return valueOf(model, g, cur, unit, kept, depth);
    // What a feature has that is said to be another one is what that one has, which is not looked for here.
    const said = [g, ...redefinedClosure(model, g)].find((x) => x.attrs.value !== undefined || endUnread(x) !== undefined);
    if (said !== undefined) {
      const path = segs.slice(0, i + 1).join('.');
      const why = endUnread(said);
      return { refusal: why === undefined ? `\`${path}\` is \`${cellText(said.attrs.value) ?? ''}\`, and this reading does not look there for what it has` : `the end \`${path}\` is not read: ${why}` };
    }
    if (g.attrs.isEnd === true) return { refusal: `the end \`${segs.slice(0, i + 1).join('.')}\` is the feature that is connected to it, and this reading does not look there for what it has` };
    cur = g;
  }
  return undefined;
}

/** The number a value read is, exactly, and the unit that number is in; none for a derivation that has no exact one. */
export function exactOf(v: Extract<InstanceRead, { value: unknown }>): [exact: Rational | undefined, unit: string | undefined] {
  const unit = (u: string | undefined): string | undefined => (u === undefined || u === '' ? undefined : u);
  return v.written === undefined ? [v.exact, unit(v.unit)] : [statedRational(v.written.value, v.written.text), unit(v.written.unit)];
}

/** The value `f` has in the instance `inst`: a number or a derivation over the instance's own features, in `unit`. */
export function valueOf(model: Model, f: ElementRecord, inst: ElementRecord, unit: string, kept: ReadonlySet<string>, depth = 0): InstanceRead {
  // A value written with `=` binds the feature in every instance (KerML 8.3.4.10.2): another value redefining it
  // makes the model contradict itself.
  let holder: ElementRecord | undefined = f;
  for (const g of redefinedClosure(model, f)) {
    const bound = g.attrs.value !== undefined && g.attrs.defaultValue !== true && g.attrs.initialValue !== true;
    if (bound && f.attrs.value !== undefined && (g.attrs.value !== f.attrs.value || cellText(g.attrs.unit) !== cellText(f.attrs.unit))) {
      return { refusal: `${q(model, g.id)} is bound with \`=\` in every instance, and ${q(model, f.id)} gives it another value: the model contradicts itself — no verdict (a \`default\` is the value a redefinition may replace)`, contradicts: true };
    }
  }
  if (f.attrs.value === undefined) holder = redefinedClosure(model, f).find((g) => g.attrs.value !== undefined);
  if (holder === undefined) return undefined;
  const raw = holder.attrs.value;
  // The number written is not the value where a binding or an asserted equation gives another.
  if (sharedDefinitions(model).contradiction(holder) !== undefined || statedAgainstBoundSomewhere(model, holder)) {
    return { refusal: `${q(model, holder.id)} is given another value by a binding: the model contradicts itself — no verdict`, contradicts: true };
  }
  // Or it does in this instance alone: `bind q = k;` in a variant is no fact of the others.
  if (defaultGivesWay(model, holder) || defaultGivesWayIn(model, holder, sharedDefinitions(model).instanceNameOf(inst.id))) {
    return { refusal: `the default of ${q(model, holder.id)} gives way to a binding or an asserted equation, which this reading does not follow` };
  }
  if (typeof raw === 'boolean') return { value: raw };
  // No unit asked for: the unit the feature is declared in, at the root of what it redefines.
  const asked = unit !== '';
  if (!asked) {
    const root = [...redefinedClosure(model, f)].reverse().find((g) => (cellText(g.attrs.unit)?.trim() ?? '') !== '');
    unit = cellText(root?.attrs.unit)?.trim() ?? cellText(holder.attrs.unit)?.trim() ?? '';
  }
  const lit = numericLiteral(raw);
  if (lit !== undefined) {
    const text = typeof holder.attrs.valueText === 'string' ? { text: holder.attrs.valueText } : {};
    const from = cellText(holder.attrs.unit)?.trim() ?? '';
    if (from === '' && unit === '') {
      const kind = declaredFacetsOf(model, f.id).kindDimension;
      return kind === undefined || dimEqual(kind, DIMENSIONLESS) ? { value: lit, written: { value: lit, ...text } } : { value: lit, dim: kind, written: { value: lit, ...text } };
    }
    if (from === '') {
      // A bare number that redefines one stated in a unit does not say it is in that unit: a check reads it as plain.
      return asked ? { refusal: `${q(model, holder.id)} is stated without a unit, and the feature it redefines is stated in ${unit}` } : { value: lit, written: { value: lit, ...text } };
    }
    if (from === unit) return { value: lit, unit, written: { value: lit, unit, ...text } };
    const a = resolveUnit(from);
    const b = unit === '' ? undefined : resolveUnit(unit);
    if (a === undefined || b === undefined || !dimEqual(a.dimension, b.dimension)) {
      return { refusal: `${q(model, holder.id)} is stated in ${from}, which does not convert to ${unit === '' ? 'the unit it is declared without' : unit}` };
    }
    return { value: (lit * a.factorToSI + (a.offsetSI ?? 0) - (b.offsetSI ?? 0)) / b.factorToSI, unit, written: { value: lit, unit: from, ...text } };
  }
  if (typeof raw !== 'string') return undefined;
  let node: ExprNode;
  // A derivation with `[unit]` literals is read in SI, each literal folded with its dimension.
  let lowered: ReturnType<typeof parseRelationBody>;
  try {
    node = parseExpr(raw);
  } catch {
    lowered = parseRelationBody(raw);
    if (lowered === undefined || !lowered.resolved) return undefined;
    node = substituteLiterals(lowered.node, lowered.literals);
  }
  let refusal: string | undefined;
  // Each operand as read, in its own unit: a derivation over quantities is evaluated in SI, its dimension checked.
  const operands = new Map<string, Extract<InstanceRead, { value: unknown }>>();
  const readOperand = (name: string) => {
    const g = readPath(model, inst, name.split('.'), '', kept, depth + 1);
    if (g !== undefined && 'refusal' in g) refusal ??= g.refusal;
    if (g !== undefined && 'value' in g) operands.set(name, g);
    return g !== undefined && 'value' in g ? g : undefined;
  };
  evaluate(node, (name) => readOperand(name)?.value);
  if (refusal !== undefined) return { refusal };
  const quantities = lowered !== undefined || [...operands.values()].some((o) => o.dim !== undefined || (o.unit ?? '') !== '');
  if (quantities) {
    const dims = new Map<string, Dimension>();
    for (const [k, l] of lowered?.literals ?? []) dims.set(k, l.dimension);
    const si = new Map<string, number | boolean>();
    for (const [name, o] of operands) {
      if (typeof o.value !== 'number') {
        si.set(name, o.value);
        dims.set(name, DIMENSIONLESS);
        continue;
      }
      if (o.dim !== undefined) {
        si.set(name, o.value);
        dims.set(name, o.dim);
        continue;
      }
      const u = (o.unit ?? '') === '' ? null : resolveUnit(o.unit!);
      if (u === undefined || (u !== null && u.offsetSI)) {
        return { refusal: `${q(model, holder.id)} is derived from ${name}, stated in ${o.unit}, which this reading does not convert` };
      }
      si.set(name, u === null ? o.value : o.value * u.factorToSI);
      dims.set(name, u === null ? DIMENSIONLESS : u.dimension);
    }
    const d = dimensionOf(lowered?.node ?? node, dims);
    if (d === null) return { refusal: `the derivation of ${q(model, holder.id)} combines values whose dimensions do not agree` };
    const inSI = (name: string): Rational | undefined => {
      const o = operands.get(name);
      const [exact, of] = o === undefined ? [] : exactOf(o);
      return exact && siRational(exact, of);
    };
    const r = evaluateDecided(node, (name) => si.get(name), inSI);
    if (!('value' in r) || typeof r.value !== 'number' || !Number.isFinite(r.value)) return undefined;
    // In the unit asked for, or else in the first operand unit of the result's dimension, or else in SI.
    const target =
      unit !== ''
        ? unit
        : [...operands.values()].map((o) => o.unit ?? '').find((x) => x !== '' && dimEqual(resolveUnit(x)?.dimension ?? DIMENSIONLESS, d) && resolveUnit(x) !== undefined);
    if (target !== undefined && target !== '') {
      const b = resolveUnit(target);
      if (b === undefined || !dimEqual(b.dimension, d) || b.offsetSI) {
        return { refusal: `the derivation of ${q(model, holder.id)} does not convert to ${target}` };
      }
      const one = siRational({ num: 1n, den: 1n }, target);
      const exact = r.exact && one && divideRationals(r.exact, one);
      return { value: r.value / b.factorToSI, unit: target, ...(exact ? { exact } : {}) };
    }
    const exact = r.exact === undefined ? {} : { exact: r.exact };
    return dimEqual(d, DIMENSIONLESS) ? { value: r.value, ...exact } : { value: r.value, dim: d, ...exact };
  }
  const exactly = (name: string): Rational | undefined => (operands.has(name) ? exactOf(operands.get(name)!)[0] : undefined);
  const r = evaluateDecided(node, (name) => operands.get(name)?.value, exactly);
  if ('value' in r && typeof r.value === 'number' && Number.isFinite(r.value)) return { value: r.value, ...(r.exact === undefined ? {} : { exact: r.exact }) };
  if ('value' in r && typeof r.value === 'boolean') return { value: r.value };
  // What this walk cannot read (an equation beside the feature) is the evaluator's, where the feature is read where it is
  // declared, and no variant is selected: the evaluator reads the declared values, never the selected ones.
  if (inst.id === holder.ownerId && kept.size === 0) {
    const e = evaluateFeatureValue(model, holder.id);
    if ('value' in e && typeof e.value === 'boolean') return { value: e.value };
    const { unit: declared, kindDimension } = declaredFacetsOf(model, holder.id);
    if ('value' in e && typeof e.value === 'number' && (unit === '' || unit === declared)) {
      return declared !== undefined ? { value: e.value, unit: declared } : { value: e.value, ...(kindDimension !== undefined && !dimEqual(kindDimension, DIMENSIONLESS) ? { dim: kindDimension } : {}) };
    }
  }
  return undefined;
}
