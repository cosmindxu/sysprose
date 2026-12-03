/**
 * Reading a value in one instance of a configuration: a dotted path walked through the instances it names (each step
 * the feature the instance has — its own redefinition first, then the nearest inherited one — a variation read as the
 * variant the configuration selects), the value a number or a derivation over the instance's own features, converted
 * into the unit asked for. A value written with `=` binds the feature in every instance (KerML 8.3.4.10.2): another
 * value redefining it is a contradiction, refused with a sentence naming both. Shared by `links --budget` and the
 * per-configuration evaluation of `variability`.
 */

import { isUsage, type ElementRecord, type Model } from '@core/index';
import { evaluateFeatureValue } from './evaluate-model';
import { evaluate, parseExpr, type ExprNode } from './expr';
import { effectiveFeatures, redefinedClosure } from './inheritance';
import { dimEqual, resolveUnit } from './units';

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

/** The feature named `name` that `inst` has: its own, else the nearest one it inherits (a redefinition masks). */
export function featureIn(model: Model, inst: ElementRecord, name: string): ElementRecord | undefined {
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
  return sel.length === 1 ? sel[0] : undefined;
}

/** A value read, with the unit its number is in when it is a stated quantity (absent for a derivation's result). */
export type InstanceRead = { value: number | boolean; unit?: string } | { refusal: string } | undefined;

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
    const g = asSelected(model, f, kept);
    if (g === undefined) return undefined;
    if (i === segs.length - 1) return valueOf(model, g, cur, unit, kept, depth);
    cur = g;
  }
  return undefined;
}

/** The value `f` has in the instance `inst`: a number or a derivation over the instance's own features, in `unit`. */
export function valueOf(model: Model, f: ElementRecord, inst: ElementRecord, unit: string, kept: ReadonlySet<string>, depth = 0): InstanceRead {
  // A value written with `=` binds the feature in every instance (KerML 8.3.4.10.2): another value redefining it
  // makes the model contradict itself.
  let holder: ElementRecord | undefined = f;
  for (const g of redefinedClosure(model, f)) {
    const bound = g.attrs.value !== undefined && g.attrs.defaultValue !== true && g.attrs.initialValue !== true;
    if (bound && f.attrs.value !== undefined && (g.attrs.value !== f.attrs.value || cellText(g.attrs.unit) !== cellText(f.attrs.unit))) {
      return { refusal: `${q(model, g.id)} is bound with \`=\` in every instance, and ${q(model, f.id)} gives it another value: the model contradicts itself — no verdict (a \`default\` is the value a redefinition may replace)` };
    }
  }
  if (f.attrs.value === undefined) holder = redefinedClosure(model, f).find((g) => g.attrs.value !== undefined);
  if (holder === undefined) return undefined;
  const raw = holder.attrs.value;
  if (typeof raw === 'boolean') return { value: raw };
  // No unit asked for: the unit the feature is declared in, at the root of what it redefines.
  if (unit === '') {
    const root = [...redefinedClosure(model, f)].reverse().find((g) => (cellText(g.attrs.unit)?.trim() ?? '') !== '');
    unit = cellText(root?.attrs.unit)?.trim() ?? cellText(holder.attrs.unit)?.trim() ?? '';
  }
  const lit = numericLiteral(raw);
  if (lit !== undefined) {
    const from = cellText(holder.attrs.unit)?.trim() ?? '';
    if (from === '' || from === unit) return { value: lit, unit: from === '' ? unit : from };
    const a = resolveUnit(from);
    const b = unit === '' ? undefined : resolveUnit(unit);
    if (a === undefined || b === undefined || !dimEqual(a.dimension, b.dimension)) {
      return { refusal: `${q(model, holder.id)} is stated in ${from}, which does not convert to ${unit === '' ? 'the unit it is declared without' : unit}` };
    }
    return { value: (lit * a.factorToSI + (a.offsetSI ?? 0) - (b.offsetSI ?? 0)) / b.factorToSI, unit };
  }
  if (typeof raw !== 'string') return undefined;
  let node: ExprNode;
  try {
    node = parseExpr(raw);
  } catch {
    return undefined;
  }
  let refusal: string | undefined;
  const r = evaluate(node, (name) => {
    const g = readPath(model, inst, name.split('.'), '', kept, depth + 1);
    if (g !== undefined && 'refusal' in g) refusal ??= g.refusal;
    return g !== undefined && 'value' in g ? g.value : undefined;
  });
  if (refusal !== undefined) return { refusal };
  if ('value' in r && typeof r.value === 'number' && Number.isFinite(r.value)) return { value: r.value };
  if ('value' in r && typeof r.value === 'boolean') return { value: r.value };
  // What this walk cannot read (a unit literal in a derivation, an equation beside the feature) is the evaluator's,
  // where the feature is read where it is declared.
  if (inst.id === holder.ownerId) {
    const e = evaluateFeatureValue(model, holder.id);
    if ('value' in e && (typeof e.value === 'number' || typeof e.value === 'boolean')) return { value: e.value };
  }
  return undefined;
}

