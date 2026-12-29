/**
 * A unit the model declares itself, under a name this tool holds another unit by.
 *
 * `attribute <gal> imperialGallon : VolumeUnit { … }` makes `[gal]` that gallon wherever the name reaches it (KerML full
 * resolution: a name in brackets is a name). The table of units ({@link ./units}) knows no model and has the US gallon by it.
 * So in the reading every check is handed ({@link ./path-values}) such a unit stands under a name that table does not have, and
 * a relation over it is undecided as one over any unknown unit is, in every reader alike. The model's own conversion is not
 * applied; it is only asked whether it says what the table says, and then the unit is the table's.
 */
import type { AttrValue, ElementId, ElementRecord, Model } from '@core/index';
import { isUsage } from '@core/index';
import { resolveDeclaredTypeName } from '@library/resolve';
import { resolveFullName } from './bind';
import { FIELDS, noted, writtenText, type PutInText } from './calculation-calls';
import { conforms } from './conformance';
import { textOf, tokensOf } from './expression-tokens';
import { generalizationsOf } from './inheritance';
import { dimEqual, normalizeUnitRef, prefixFactor, resolveUnit, type Unit } from './units';

const OWN = ' (declared by this model)';
/** The unit `written`, held under a name the table of units does not have. */
const asOwn = (written: string): string => `${written}${OWN}`;
/** What the author wrote for a unit held as the model's own; `undefined` for any other. */
export const ownUnitWritten = (unit: string): string | undefined => (unit.endsWith(OWN) ? unit.slice(0, -OWN.length) : undefined);

/** The names in a unit reference: the whole of it, for a name may hold a `/`, and each factor of it. */
const namesInUnit = (ref: string): string[] => [normalizeUnitRef(ref), ...(ref.match(/(?:'(?:[^'\\]|\\.)+'|[^\s*/^·⋅():'\d⁰¹²³⁴⁵⁶⁷⁸⁹⁻+-][^\s*/^·⋅():'⁰¹²³⁴⁵⁶⁷⁸⁹⁻]*)(?:::(?:'(?:[^'\\]|\\.)+'|[^\s*/^·⋅():'⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+))*/g) ?? []).map(normalizeUnitRef)];
const lastOf = (name: string): string => name.slice(name.lastIndexOf('::') + 1).replace(/^:/, '');
const quoted = (name: string): string => name.split('::').map((s) => (/^[A-Za-z_]\w*$/.test(s) ? s : `'${s.replace(/[\\']/g, '\\$&')}'`)).join('::');

class OwnUnits {
  private readonly asked = new Map<ElementId, Unit | null | undefined>();
  constructor(private readonly model: Model) {}

  /** Is `el` declared as a unit or a scale: typed by one of the library's, or a special of a unit? */
  private isUnit(el: ElementRecord): boolean {
    if (el.attrs.isLibrary === true || !isUsage(el.eClass)) return false;
    const root = this.model.hasLibrary ? resolveDeclaredTypeName(this.model, 'MeasurementReferences::TensorMeasurementReference', null, el.id) : undefined;
    const written = typeof el.attrs.type === 'string' ? el.attrs.type.split(',').map((t) => t.trim()) : [];
    if (root === undefined) return written.some((t) => /(?:Unit|Scale)'?$/.test(t));
    return (
      generalizationsOf(this.model, el.id).some((g) => conforms(this.model, g.id, root.id)) ||
      written.some((t) => {
        const type = resolveDeclaredTypeName(this.model, t, el.ownerId, el.id);
        return type !== undefined && conforms(this.model, type.id, root.id);
      })
    );
  }

  /** What `el` says it is, by units of the table: `null` where it says nothing, `undefined` where that is not read. */
  private said(el: ElementRecord): Unit | null | undefined {
    if (this.asked.has(el.id)) return this.asked.get(el.id);
    this.asked.set(el.id, undefined);
    const unit = this.saidOf(el);
    this.asked.set(el.id, unit);
    return unit;
  }

  private saidOf(el: ElementRecord): Unit | null | undefined {
    const formula = (text: unknown): Unit | undefined => (typeof text === 'string' && !this.hasOwn(text, el) ? resolveUnit(text) : undefined);
    if (el.attrs.value !== undefined) return el.attrs.unit === undefined ? formula(el.attrs.value) : undefined;
    const redefining = (of: ElementRecord, name: string): ElementRecord | undefined =>
      this.model.children(of.id).find((c) => c.declaredName === name || (Array.isArray(c.attrs.redefines) && c.attrs.redefines.some((r) => lastOf(String(r)) === name)));
    const conversion = redefining(el, 'unitConversion');
    if (conversion === undefined) return this.model.children(el.id).some((c) => isUsage(c.eClass)) ? undefined : null;
    const from = formula(redefining(conversion, 'referenceUnit')?.attrs.value);
    const factor = redefining(conversion, 'conversionFactor')?.attrs.value;
    const by = typeof factor === 'number' ? factor : prefixFactor(lastOf(String(redefining(conversion, 'prefix')?.attrs.value ?? '')));
    return from === undefined || by === undefined || from.offsetSI ? undefined : { ...from, factorToSI: from.factorToSI * by };
  }

  /** Is `el`, which the name `name` reaches, another unit than the one the table has by that name? */
  private isOther(name: string, el: ElementRecord): boolean {
    const held = resolveUnit(lastOf(name));
    if (held === undefined) return false;
    const names = [el.declaredName, el.declaredShortName].filter((n): n is string => typeof n === 'string');
    // An alias of a unit of the library: the table has that one by its own name.
    const said = el.attrs.isLibrary === true ? resolveUnit(names[0] ?? '') : this.said(el);
    if (el.attrs.isLibrary === true && names.includes(lastOf(name))) return false;
    // `attribute <m> metre : LengthUnit;` says no more than its names do.
    if (said === null) return !(names.includes(held.name) && names.every((n) => resolveUnit(n)?.name === held.name));
    return said === undefined || !dimEqual(said.dimension, held.dimension) || (said.offsetSI ?? 0) !== (held.offsetSI ?? 0) || Math.abs(said.factorToSI / held.factorToSI - 1) > 1e-12;
  }

  /** The names by which some declaration of the model may have another unit than the table: most models have none. */
  names = new Set<string>();
  gather(): boolean {
    for (const el of this.model.all()) {
      if (el.attrs.isLibrary === true) continue;
      const alias = el.eClass === 'Membership' ? this.model.get(el.target?.[0] ?? '') : undefined;
      for (const n of [el.declaredName, el.declaredShortName]) {
        if (typeof n !== 'string' || resolveUnit(n) === undefined) continue;
        if (alias !== undefined ? alias.attrs.isLibrary === true || this.isUnit(alias) : this.isUnit(el)) this.names.add(n);
      }
    }
    return this.names.size > 0;
  }

  /** Does the unit reference `ref`, written in `at`, hold a unit the model has by a name the table has another by? */
  hasOwn(ref: string, at: ElementRecord): boolean {
    return namesInUnit(ref).some((name) => {
      if (!this.names.has(lastOf(name))) return false;
      const el = resolveFullName(this.model, quoted(name), at.id);
      return el !== undefined && (el.attrs.isLibrary === true || this.isUnit(el)) && this.isOther(name, el);
    });
  }
}

/** `model` with every unit it declares itself under a name of the table's held as its own, or `model` where there is none. */
export function ownUnitsPutIn(model: Model): Model {
  const own = new OwnUnits(model);
  if (!own.gather()) return model;
  const changes = new Map<ElementId, Record<string, AttrValue | undefined>>();
  const put: PutInText[] = [];
  for (const el of model.all()) {
    if (el.attrs.isLibrary === true) continue;
    const change: Record<string, AttrValue | undefined> = {};
    if (typeof el.attrs.unit === 'string' && own.hasOwn(el.attrs.unit, el)) change.unit = asOwn(el.attrs.unit);
    for (const field of FIELDS) {
      const text = el.attrs[field];
      if (typeof text !== 'string' || !text.includes('[')) continue;
      const out = textOf(tokensOf(text).map((t) => (t.is === 'unit' && own.hasOwn(t.text.slice(1, -1), el) ? { ...t, text: `[${asOwn(t.text.slice(1, -1))}]` } : t)));
      if (out === text) continue;
      change[field] = out;
      put.push({ id: el.id, field, written: writtenText(el, field), formula: writtenText({ attrs: { ...el.attrs, ...change } }, field) });
    }
    if (Object.keys(change).length > 0) changes.set(el.id, change);
  }
  return noted(model, changes, new Map(), put);
}
