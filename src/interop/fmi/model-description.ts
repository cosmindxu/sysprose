/**
 * Generate an FMI 3.0 `modelDescription.xml` from a SysML v2 block (a part
 * definition/usage), mapping its interface to FMI model variables.
 *
 * Mapping (SysML → FMI):
 *  - the block itself           → the FMU model (modelName / modelIdentifier);
 *  - a feature's `attrs.direction` `in`/`out`  → causality `input`/`output`;
 *    `inout` → `local` (FMI has no bidirectional causality);
 *  - a directionless AttributeUsage → `parameter` (a fixed design value); one whose value is worked out from other features of
 *    the block is no value to set: `calculatedParameter`, or `local` where an input is among them, with `initial="approx"`;
 *  - a directionless PortUsage      → `local`;
 *  - what the block inherits is its own too, at the value of the nearest redefinition;
 *  - a port that has features of its own is no number: it is left out, and {@link FmiModelDescription.notes} says so;
 *  - the feature's declared type    → FMI type (Real→Float64, Integer→Int64,
 *    Boolean→Boolean, String→String; default Float64);
 *  - `attrs.value`                  → the variable `start` (none for a feature two
 *    asserted equations give two values: it reads as one with no value);
 *  - the feature's unit (via {@link dimensionalFacets}) → a Unit definition +
 *    the variable's `unit` reference, with a `<BaseUnit>` carrying the SI base
 *    exponents when the dimension is known and the `factor` / `offset` of the
 *    unit's affine map to SI (`Wh` → factor 3600, `°C` → offset 273.15).
 *
 * Pure and DOM-free (string generation only), so it is exhaustively unit-testable
 * and runs in the browser. This is the description half of an FMU; {@link
 * exportFmu} packages it into the `.fmu` zip.
 */

import { isStringLiteral } from '@core/strings';
import { hasOtherNames } from '@semantics/reading-names';
import { pathValuesNested, inItsNames, writtenModel } from '@semantics/path-values';
import { statedBy } from '@semantics/connected-ends';
import { type ElementId, type ElementRecord, type Model } from '@core/index';
import { propagateValues } from '@semantics/connectors';
import { definingEquationFor, equationRecord, equationText, readsContradictedDefinition, relationNamesOf } from '@semantics/defining-equation';
import { effectiveFeatures, effectiveNameOf, redefinedClosure } from '@semantics/inheritance';
import { relationScope, storageScaleOf } from '@semantics/relations';
import { boundTo, dimensionalFacets, type DerivationMemo } from '@semantics/units-eval';
import { DIMENSIONLESS, dimEqual, resolveUnit, siSymbolOf, type Dimension } from '@semantics/units';
import { PRODUCT_NAME } from '../../branding';

/** An FMI scalar type this exporter emits. */
export type FmiType = 'Float64' | 'Int64' | 'Boolean' | 'String';

/** One FMI model variable derived from a SysML feature. */
export interface FmiVariable {
  /** Source SysML feature id. */
  featureId: ElementId;
  name: string;
  valueReference: number;
  type: FmiType;
  causality: 'parameter' | 'calculatedParameter' | 'input' | 'output' | 'local';
  variability: 'fixed' | 'continuous' | 'discrete';
  /** Start value (always present for parameter/input; omitted for calculated outputs). */
  start?: string;
  /**
   * Set where the model gives this parameter or input no start because two asserted equations give its feature two
   * values, or its value is tied to such a feature: `start` is then the type's default, which FMI requires and the
   * model does not state. A co-simulation holds no input at it.
   */
  startWithheld?: true;
  /**
   * Set where the model states no start for this parameter or input: `start` is the type's default, which FMI requires
   * and the model does not state. A co-simulation holds no input at it, as at {@link startWithheld}: its outputs read
   * back as NaN until the master or the caller sets it.
   */
  startDefaulted?: true;
  /** Explicit `initial` — `exact` for a `local` that carries a start, `approx` for one that is worked out from others. */
  initial?: 'exact' | 'approx';
  /** Referenced Unit name (Float64 only). */
  unit?: string;
  description?: string;
}

/** A distinct unit used by some variable, with its SI base exponents when known. */
export interface FmiUnit {
  name: string;
  dimension?: Dimension;
  /**
   * The multiplier taking a value in this unit to the coherent SI unit
   * (`Wh` → 3600). Omitted when it is 1 or the unit does not resolve. FMI's
   * `<BaseUnit>` defines `value_SI = factor · value + offset`, so leaving it
   * out of a non-coherent unit exported `640 [Wh]` as if it were 640 J.
   */
  factor?: number;
  /** The additive offset to the coherent SI unit (`°C` → 273.15). */
  offset?: number;
}

/** The generated FMI model description plus the structured data behind it. */
export interface FmiModelDescription {
  modelName: string;
  modelIdentifier: string;
  variables: FmiVariable[];
  units: FmiUnit[];
  xml: string;
  /** What of the block is not in the description, as sentences; they are in the file as well. */
  notes: string[];
}

/** Options for {@link fmiModelDescription}. */
export interface FmiExportOptions {
  /** Overrides the generation timestamp (ISO string) for deterministic output. */
  generationDate?: string;
}

/* ────────────────────────────── mapping ─────────────────────────────── */

/**
 * The feature's declared type name — the parser's pre-resolution `attrs.type` /
 * `attrs.typeRef` string first (a text-loaded `attribute n : Integer` before name
 * resolution), then a resolved FeatureTyping's declaredName.
 */
function declaredTypeName(model: Model, feat: ElementRecord): string {
  // A redefinition that says no type has the one of what it redefines.
  for (const f of lineOf(model, feat)) {
    const name = ownTypeName(model, f);
    if (name !== '') return name;
  }
  return '';
}

/** A feature and all it redefines, nearest first. */
const lineOf = (model: Model, f: ElementRecord): ElementRecord[] => [f, ...redefinedClosure(model, f)];

function ownTypeName(model: Model, feat: ElementRecord): string {
  const attrType = feat.attrs.type ?? feat.attrs.typeRef;
  if (typeof attrType === 'string' && attrType.trim() !== '') return attrType.trim();
  // The first typing, not the first type: a subsetting listed before a typing an edit added is not the declared type.
  const typing = model.relationshipsFrom(feat.id).find((r) => r.eClass === 'FeatureTyping');
  return (typing?.target ?? []).map((t) => model.get(t)?.declaredName).find((n) => n !== undefined) ?? '';
}

const INT_TYPE_NAMES = new Set([
  'integer', 'natural', 'positive', 'count',
  'int', 'int8', 'int16', 'int32', 'int64',
  'uint', 'uint8', 'uint16', 'uint32', 'uint64',
]);

/** FMI type for a feature, from its declared type name (default Float64). */
function fmiTypeOf(model: Model, feat: ElementRecord): FmiType {
  // Last qualified-name segment, lowercased (e.g. `ScalarValues::Integer` → integer).
  const name = declaredTypeName(model, feat).split(/[:.]/).pop()!.trim().toLowerCase();
  if (name === 'boolean' || name === 'bool') return 'Boolean';
  if (name === 'string' || name === 'text') return 'String';
  if (INT_TYPE_NAMES.has(name)) return 'Int64';
  return 'Float64'; // Real / Number / unknown → the safe numeric default
}

/**
 * Does the value written on `feat` read no name — a number, a Boolean or a quoted String? Such a value is the
 * feature's own whatever the asserted equations beside it: no equation reaches it.
 */
function writesLiteral(feat: ElementRecord): boolean {
  const written = feat.attrs.value;
  return (
    typeof written === 'number' ||
    typeof written === 'boolean' ||
    (typeof written === 'string' && isStringLiteral(written))
  );
}

/**
 * Is the start of `feat` withheld (`FmiVariable.startWithheld`)? It is for a feature two asserted equations give two
 * values, or whose value is tied to such a feature (`readsContradictedDefinition`): `evaluateFeatureValue` returns the
 * first equation written, which is no value the model states, and it was the start — 50 or 60 by the order of the
 * text. A parameter or input is then given the type's default below, as one the model gives no value, and a `local`
 * carries none. A literal written on the feature keeps its start (`writesLiteral`), even where the listing of the
 * equations failed, which reads every feature as one: any other written value is withheld there, since what it reads
 * is unknown. The withholding is as wide as the abstention's, which is by feature, not by instance: a definition
 * whose own equation is consistent loses its start while a usage of it in another element writes the second.
 */
function withholdsStart(model: Model, feat: ElementRecord): boolean {
  return !writesLiteral(feat) && readsContradictedDefinition(model, feat.id);
}

/**
 * The description of a variable whose `start` is the type's default only because FMI requires one
 * ({@link FmiVariable.startWithheld}): a reader of the XML must not take it for a value of the model.
 */
export const START_WITHHELD_NOTE =
  'start is the type default, not a model value: asserted equations give this feature, or one it is tied to, two values';

/** The description of a variable whose `start` is the type's default because the model states none ({@link FmiVariable.startDefaulted}). */
export const START_DEFAULTED_NOTE = 'start is the type default, not a model value: the model states none this tool reads';

/** Format a feature's value as an FMI `start` string for the given type, or undefined. */
function startOf(model: Model, feat: ElementRecord, type: FmiType): string | undefined {
  // What a binding carries to a feature without a value is its value too (`bind x = b;` with b at 9).
  const v = propagateValues(model, { flows: false }).get(feat.id);
  if (type === 'Boolean') return v === true ? 'true' : v === false ? 'false' : undefined;
  if (type === 'String') return typeof v === 'string' && !(typeof feat.attrs.value === 'string' && !writesLiteral(feat) && v === feat.attrs.value) ? v : undefined;
  if (typeof v === 'number' && Number.isFinite(v)) {
    // An Int64 start is integral: a value that is not (`n : Integer = 7 / 2`) has none, for 4 is not the 3.5 the model gives.
    if (Number.isInteger(v) && !Number.isSafeInteger(v)) return pastTheExact(model, feat, v, type);
    return type !== 'Int64' || Number.isInteger(v) ? String(v) : undefined;
  }
  if (typeof v === 'boolean') return v ? '1' : '0';
  return undefined;
}

/**
 * The start of a whole number `v` past 2^53, where a number of this program is rounded: the digits the model writes for it, of the
 * feature or of what it is bound to. For an Int64 there is none where the model writes none, or more than its 64 bits hold.
 */
function pastTheExact(model: Model, feat: ElementRecord, v: number, type: FmiType): string | undefined {
  const seen = new Set<ElementId>([feat.id]);
  for (const id of seen) {
    const by = statedBy(model, model.require(id));
    if (by === undefined) {
      for (const f of lineOf(model, model.require(id))) for (const partner of boundTo(model, f.id, new Map())) seen.add(partner);
      continue;
    }
    // As the author wrote it: the reading has such a number as a sum.
    const { valueText, value } = (writtenModel(model).get(by.id) ?? by).attrs;
    const digits = String(valueText ?? value).trim();
    if (!/^[-+]?\d+$/.test(digits) || Number(digits) !== v) continue;
    const exact = BigInt(digits.replace(/^\+/, ''));
    if (type !== 'Int64' || BigInt.asIntN(64, exact) === exact) return String(exact);
  }
  return type === 'Int64' ? undefined : String(v);
}

/** A type-appropriate default start (FMI requires one for parameter/input). */
function defaultStart(type: FmiType): string {
  return type === 'Boolean' ? 'false' : type === 'String' ? '' : '0';
}

/** The unit the value of a feature is in: the one it declares, else the coherent SI unit of what it is a quantity of. */
function unitOf(model: Model, id: ElementId, memo: DerivationMemo): string | undefined {
  const declared = dimensionalFacets(model, id).unit;
  if (declared !== undefined) return declared;
  const dimension = storageScaleOf(model, id, memo)?.dimension;
  return dimension === undefined || dimEqual(dimension, DIMENSIONLESS) ? undefined : siSymbolOf(dimension);
}

/** What a feature is: one written without a keyword is what it redefines (`:>> k = 5.0;`). */
function kindOf(model: Model, f: ElementRecord): string {
  if (f.eClass !== 'ReferenceUsage') return f.eClass;
  return redefinedClosure(model, f).find((g) => g.eClass === 'AttributeUsage' || g.eClass === 'PortUsage')?.eClass ?? f.eClass;
}

/** The direction of a feature: its own, else the one of what it redefines. */
const directionOf = (model: Model, f: ElementRecord): unknown => lineOf(model, f).find((g) => typeof g.attrs.direction === 'string')?.attrs.direction;

/** The name a feature has in the model: the reading the checks are handed may have another ({@link ../../semantics/names-put-in}). */
function nameIn(model: Model, f: ElementRecord): string | undefined {
  const written = writtenModel(model);
  const own = written.get(f.id);
  return own === undefined ? effectiveNameOf(model, f) : effectiveNameOf(written, own);
}

/** The causality of a feature from its direction + metaclass. */
function causalityOf(model: Model, feat: ElementRecord): FmiVariable['causality'] {
  const dir = directionOf(model, feat);
  if (dir === 'in') return 'input';
  if (dir === 'out') return 'output';
  if (dir === 'inout') return 'local';
  // Directionless: a plain attribute is a fixed parameter; a port is a local.
  return kindOf(model, feat) === 'AttributeUsage' ? 'parameter' : 'local';
}

/** The FMI variability for a (type, causality) pair. */
function variabilityOf(type: FmiType, causality: FmiVariable['causality']): FmiVariable['variability'] {
  if (causality === 'parameter' || causality === 'calculatedParameter') return 'fixed';
  return type === 'Float64' ? 'continuous' : 'discrete';
}

/**
 * Interface features of a block: its Attribute/Port usages, and its directed reference features (a keyword-less
 * `in x : Real;` is a ReferenceUsage with a direction, SysML v2 §8.2.2.6 DefaultReferenceUsage), those it inherits included.
 */
function interfaceFeatures(model: Model, blockId: ElementId): ElementRecord[] {
  return effectiveFeatures(model, blockId).filter(
    (c) =>
      c.attrs.isLibrary !== true &&
      (c.eClass === 'AttributeUsage' ||
        c.eClass === 'PortUsage' ||
        (c.eClass === 'ReferenceUsage' && c.attrs.isEnd !== true && (kindOf(model, c) !== 'ReferenceUsage' || directionOf(model, c) !== undefined))),
  );
}

/** Is it a port with features of its own? Such a port is no number, and what it carries is not in the description. */
const isStructured = (model: Model, f: ElementRecord): boolean =>
  kindOf(model, f) === 'PortUsage' && effectiveFeatures(model, f.id).some((g) => g.attrs.isLibrary !== true);

/**
 * Is the value of `feat` worked out from other `features` of the block, and from an input among them? It is where what gives it the
 * value reads one: the value written on it or on what it redefines, else what it is bound to, else the asserted equation that
 * defines it (`assert constraint { z == k * 2.0 }`).
 */
function workedOutFrom(model: Model, feat: ElementRecord, features: readonly ElementRecord[]): 'input' | 'parameters' | undefined {
  const line = (f: ElementRecord): ElementId[] => lineOf(model, f).map((g) => g.id);
  const own = new Set(line(feat));
  const isInput = (f: ElementRecord): boolean => ['in', 'inout'].includes(directionOf(model, f) as string);
  const inputs = new Set(features.filter(isInput).flatMap(line));
  const others = new Set(features.flatMap(line).filter((id) => !own.has(id)));
  const seen = new Set<ElementId>();
  let found: 'input' | 'parameters' | undefined;
  const read = (id: ElementId): void => {
    if (inputs.has(id)) found = 'input';
    else if (others.has(id)) found ??= 'parameters';
    const f = model.get(id);
    if (f !== undefined) visit(f);
  };
  const readNames = (at: ElementRecord, text: string): void => {
    const scope = relationScope(model, at);
    for (const name of relationNamesOf(text)) {
      const id = scope.get(name);
      if (id !== undefined && !own.has(id)) read(id);
    }
  };
  const visit = (f: ElementRecord): void => {
    if (seen.has(f.id)) return;
    seen.add(f.id);
    const by = statedBy(model, f);
    if (by !== undefined) {
      if (typeof by.attrs.value === 'string' && !writesLiteral(by)) readNames(by, by.attrs.value);
      return;
    }
    // A binding says that two are one: the value is that of the one that has it.
    const partners = lineOf(model, f).flatMap((g) => boundTo(model, g.id, new Map()));
    for (const id of partners) {
      const partner = model.require(id);
      if (statedBy(model, partner) !== undefined || inputs.has(id)) read(id);
      else visit(partner);
    }
    const name = effectiveNameOf(model, f);
    if (partners.length > 0 || name === undefined || f.ownerId === null) return;
    const equation = definingEquationFor(model, f.ownerId, name);
    if (equation !== undefined && propagateValues(model, { flows: false }).get(f.id) !== undefined) readNames(equationRecord(equation), equationText(equation));
  };
  visit(feat);
  return found;
}

/**
 * Build the FMI variables for a block, assigning sequential value references.
 */
export function fmiVariablesOf(model: Model, blockId: ElementId): FmiVariable[] {
  if (hasOtherNames(model)) return inItsNames(model, fmiVariablesOf, blockId);
  model = pathValuesNested(model);
  const out: FmiVariable[] = [];
  const features = interfaceFeatures(model, blockId);
  const memo: DerivationMemo = new Map();
  let vr = 0;
  const seen = new Set<string>();
  for (const feat of features) {
    const rawName = nameIn(model, feat)?.trim() || feat.declaredShortName?.trim();
    if (!rawName || isStructured(model, feat)) continue;
    // FMI variable names must be unique; suffix collisions deterministically.
    let name = rawName;
    let i = 2;
    while (seen.has(name)) name = `${rawName}_${i++}`;
    seen.add(name);

    const type = fmiTypeOf(model, feat);
    const isInherited = feat.ownerId !== blockId;
    const from = directionOf(model, feat) === undefined ? workedOutFrom(model, feat, features) : undefined;
    const causality = from === undefined ? causalityOf(model, feat) : from === 'input' ? 'local' : 'calculatedParameter';
    const variability = variabilityOf(type, causality);
    // FMI 3.0: outputs are calculated (no start); parameter & input REQUIRE a
    // start (fall back to a type default); a local carries a start only when the
    // feature has a value, and then needs an explicit initial="exact".
    const withheld = causality !== 'output' && withholdsStart(model, feat);
    // An inherited value worked out from others is another one here where the block redefines one of them.
    const readElsewhere = isInherited && from !== undefined;
    let start = causality === 'output' || withheld || readElsewhere ? undefined : startOf(model, feat, type);
    // Not the type's default as a value: the model states none (or none this reads), so a co-simulation holds none.
    const startDefaulted = start === undefined && !withheld && (causality === 'parameter' || causality === 'input');
    if (start === undefined && (causality === 'parameter' || causality === 'input')) {
      start = defaultStart(type);
    }
    // The start FMI requires, in place of one the model does not state: marked, and said so in the description.
    const startWithheld = withheld && (causality === 'parameter' || causality === 'input');
    const initial = start === undefined ? undefined : from !== undefined ? ('approx' as const) : causality === 'local' ? ('exact' as const) : undefined;
    const unit = type === 'Float64' ? unitOf(model, feat.id, memo) : undefined;
    out.push({
      featureId: feat.id,
      name,
      valueReference: vr++,
      type,
      causality,
      variability,
      start,
      ...(startWithheld ? { startWithheld: true as const } : {}),
      ...(startDefaulted ? { startDefaulted: true as const } : {}),
      initial,
      unit,
      description:
        startWithheld || startDefaulted
          ? [feat.declaredShortName, startWithheld ? START_WITHHELD_NOTE : START_DEFAULTED_NOTE].filter(Boolean).join('; ')
          : feat.declaredShortName || undefined,
    });
  }
  return out;
}

/* ─────────────────────────── XML generation ──────────────────────────── */

/** Escape a string for an XML attribute/text node. */
function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // A line end or a tab as it stands is read back as a space.
    .replace(/[\t\n\r]/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** A valid C identifier for the FMI modelIdentifier (used as the binary name). */
function toIdentifier(name: string): string {
  let id = name.replace(/[^A-Za-z0-9_]/g, '_');
  if (id === '' || /^[0-9]/.test(id)) id = `_${id}`;
  return id;
}

/** SI base-unit exponents → FMI `<BaseUnit>` attributes (omit zero exponents). */
function baseUnitExponents(dim: Dimension): string {
  const map: Array<[keyof Dimension, string]> = [
    ['M', 'kg'],
    ['L', 'm'],
    ['T', 's'],
    ['I', 'A'],
    ['Th', 'K'],
    ['N', 'mol'],
    ['J', 'cd'],
  ];
  const parts: string[] = [];
  for (const [k, attr] of map) {
    const e = dim[k];
    if (e) parts.push(`${attr}="${e}"`);
  }
  return parts.join(' ');
}

/** What a reader of the variables must be told: which of the block they leave out, and which have a name the model does not give them. */
function remarks(model: Model, blockId: ElementId, variables: readonly FmiVariable[]): string[] {
  const renamed = variables.flatMap((v) => {
    const f = model.require(v.featureId);
    const name = nameIn(model, f)?.trim();
    return name === undefined || name === v.name || model.get(f.ownerId ?? '') === undefined ? [] : [`The variable ${v.name} is the ${name} of ${nameIn(model, model.require(f.ownerId!)) ?? 'the block'}: no two variables may have one name.`];
  });
  return [...leftOut(model, blockId), ...renamed];
}

/** What of the block its variables leave out: the ports with features of their own. */
function leftOut(model: Model, blockId: ElementId): string[] {
  const ports = interfaceFeatures(model, blockId).filter((f) => isStructured(model, f)).map((f) => nameIn(model, f) ?? 'a port without a name');
  return ports.length === 0 ? [] : [`Not in this description: what the ports ${ports.join(', ')} carry. A variable is written for a feature of the block itself only.`];
}

/**
 * Generate the FMI 3.0 `modelDescription.xml` for the block `blockId`.
 */
export function fmiModelDescription(
  model: Model,
  blockId: ElementId,
  opts: FmiExportOptions = {},
): FmiModelDescription {
  if (hasOtherNames(model)) return inItsNames(model, fmiModelDescription, blockId, opts);
  model = pathValuesNested(model);
  const block = model.get(blockId);
  const modelName = block?.declaredName?.trim() || model.qualifiedName(blockId) || 'Model';
  const modelIdentifier = toIdentifier(modelName);
  const variables = fmiVariablesOf(model, blockId);

  // Distinct units + their dimensions (for UnitDefinitions).
  const unitMap = new Map<string, FmiUnit>();
  for (const v of variables) {
    if (!v.unit || unitMap.has(v.unit)) continue;
    const resolved = resolveUnit(v.unit);
    const dim = dimensionalFacets(model, v.featureId).unitDimension ?? resolved?.dimension;
    unitMap.set(v.unit, {
      name: v.unit,
      dimension: dim ?? undefined,
      ...(resolved && resolved.factorToSI !== 1 ? { factor: resolved.factorToSI } : {}),
      ...(resolved?.offsetSI ? { offset: resolved.offsetSI } : {}),
    });
  }
  const units = [...unitMap.values()];

  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push(
    `<fmiModelDescription fmiVersion="3.0" modelName="${xmlEscape(modelName)}" ` +
      `instantiationToken="{sysml:${xmlEscape(blockId)}}" ` +
      `generationTool="${PRODUCT_NAME}"` +
      (opts.generationDate ? ` generationDateAndTime="${xmlEscape(opts.generationDate)}"` : '') +
      `>`,
  );
  lines.push(
    `  <CoSimulation modelIdentifier="${xmlEscape(modelIdentifier)}" ` +
      `canHandleVariableCommunicationStepSize="true"/>`,
  );

  const notes = remarks(model, blockId, variables);
  // Two hyphens end a comment.
  for (const n of notes) lines.splice(1, 0, `<!-- ${xmlEscape(n).replace(/-(?=-|$)/g, '- ')} -->`);

  if (units.length > 0) {
    lines.push('  <UnitDefinitions>');
    for (const u of units) {
      // A dimension-one unit (bit, byte, erlang) has no base exponents at all;
      // it still needs its <BaseUnit> when it carries a factor (1 B = 8 bit),
      // so the conversion — not just the dimension — decides.
      const parts = [
        u.dimension ? baseUnitExponents(u.dimension) : '',
        u.factor !== undefined ? `factor="${u.factor}"` : '',
        u.offset !== undefined ? `offset="${u.offset}"` : '',
      ].filter((p) => p !== '');
      if (parts.length > 0) {
        lines.push(`    <Unit name="${xmlEscape(u.name)}"><BaseUnit ${parts.join(' ')}/></Unit>`);
      } else {
        lines.push(`    <Unit name="${xmlEscape(u.name)}"/>`);
      }
    }
    lines.push('  </UnitDefinitions>');
  }

  lines.push('  <ModelVariables>');
  for (const v of variables) {
    const attrs = [
      `name="${xmlEscape(v.name)}"`,
      `valueReference="${v.valueReference}"`,
      `causality="${v.causality}"`,
      `variability="${v.variability}"`,
    ];
    if (v.initial) attrs.push(`initial="${v.initial}"`);
    if (v.description) attrs.push(`description="${xmlEscape(v.description)}"`);
    // The start of a String is a child element: an attribute holds a list, and a text has no separator of its own.
    const text = v.type === 'String' ? v.start : undefined;
    if (v.start !== undefined && text === undefined) attrs.push(`start="${xmlEscape(v.start)}"`);
    if (v.unit) attrs.push(`unit="${xmlEscape(v.unit)}"`);
    lines.push(text === undefined ? `    <${v.type} ${attrs.join(' ')}/>` : `    <String ${attrs.join(' ')}><Start value="${xmlEscape(text)}"/></String>`);
  }
  lines.push('  </ModelVariables>');

  // ModelStructure: every output is an Output and an initial unknown, and so is a calculated parameter.
  const outputs = variables.filter((v) => v.causality === 'output');
  lines.push('  <ModelStructure>');
  for (const v of outputs) lines.push(`    <Output valueReference="${v.valueReference}"/>`);
  for (const v of variables) {
    if (v.causality === 'output' || v.causality === 'calculatedParameter') lines.push(`    <InitialUnknown valueReference="${v.valueReference}"/>`);
  }
  lines.push('  </ModelStructure>');

  lines.push('</fmiModelDescription>');

  return { modelName, modelIdentifier, variables, units, notes, xml: lines.join('\n') + '\n' };
}
