/**
 * Generate an FMI 3.0 `modelDescription.xml` from a SysML v2 block (a part
 * definition/usage), mapping its interface to FMI model variables.
 *
 * Mapping (SysML → FMI):
 *  - the block itself           → the FMU model (modelName / modelIdentifier);
 *  - a feature's `attrs.direction` `in`/`out`  → causality `input`/`output`;
 *    `inout` → `local` (FMI has no bidirectional causality);
 *  - a directionless AttributeUsage → `parameter` (a fixed design value);
 *  - a directionless PortUsage      → `local`;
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

import { hasOtherNames } from '@semantics/reading-names';
import { pathValuesNested, inItsNames } from '@semantics/path-values';
import { type ElementId, type ElementRecord, type Model } from '@core/index';
import { propagateValues } from '@semantics/connectors';
import { readsContradictedDefinition } from '@semantics/defining-equation';
import { storageScaleOf } from '@semantics/relations';
import { dimensionalFacets, type DerivationMemo } from '@semantics/units-eval';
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
  causality: 'parameter' | 'input' | 'output' | 'local';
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
  /** Explicit `initial` — set to `exact` only for a `local` that carries a start. */
  initial?: 'exact';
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
    (typeof written === 'string' && /^"[^"]*"$/.test(written.trim()))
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
const START_WITHHELD_NOTE =
  'start is the type default, not a model value: asserted equations give this feature, or one it is tied to, two values';

/** The description of a variable whose `start` is the type's default because the model states none ({@link FmiVariable.startDefaulted}). */
const START_DEFAULTED_NOTE = 'start is the type default, not a model value: the model states none this tool reads';

/** Format a feature's value as an FMI `start` string for the given type, or undefined. */
function startOf(model: Model, feat: ElementRecord, type: FmiType): string | undefined {
  // What a binding carries to a feature without a value is its value too (`bind x = b;` with b at 9).
  const v = propagateValues(model, { flows: false }).get(feat.id);
  if (type === 'Boolean') return v === true ? 'true' : v === false ? 'false' : undefined;
  if (type === 'String') return typeof v === 'string' ? v : undefined;
  if (typeof v === 'number' && Number.isFinite(v)) {
    // An Int64 start is integral: a value that is not (`n : Integer = 7 / 2`) has none, for 4 is not the 3.5 the model gives.
    return type !== 'Int64' || Number.isInteger(v) ? String(v) : undefined;
  }
  if (typeof v === 'boolean') return v ? '1' : '0';
  return undefined;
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

/** The causality of a feature from its direction + metaclass. */
function causalityOf(feat: ElementRecord): FmiVariable['causality'] {
  const dir = feat.attrs.direction;
  if (dir === 'in') return 'input';
  if (dir === 'out') return 'output';
  if (dir === 'inout') return 'local';
  // Directionless: a plain attribute is a fixed parameter; a port is a local.
  return feat.eClass === 'AttributeUsage' ? 'parameter' : 'local';
}

/** The FMI variability for a (type, causality) pair. */
function variabilityOf(type: FmiType, causality: FmiVariable['causality']): FmiVariable['variability'] {
  if (causality === 'parameter') return 'fixed';
  return type === 'Float64' ? 'continuous' : 'discrete';
}

/**
 * Interface features of a block: its direct Attribute/Port usages, and its directed reference features (a keyword-less
 * `in x : Real;` is a ReferenceUsage with a direction, SysML v2 §8.2.2.6 DefaultReferenceUsage).
 */
function interfaceFeatures(model: Model, blockId: ElementId): ElementRecord[] {
  return model
    .children(blockId)
    .filter(
      (c) =>
        c.eClass === 'AttributeUsage' ||
        c.eClass === 'PortUsage' ||
        (c.eClass === 'ReferenceUsage' && typeof c.attrs.direction === 'string' && c.attrs.isEnd !== true),
    );
}

/**
 * Build the FMI variables for a block, assigning sequential value references.
 */
export function fmiVariablesOf(model: Model, blockId: ElementId): FmiVariable[] {
  if (hasOtherNames(model)) return inItsNames(model, fmiVariablesOf, blockId);
  model = pathValuesNested(model);
  const out: FmiVariable[] = [];
  const memo: DerivationMemo = new Map();
  let vr = 0;
  const seen = new Set<string>();
  for (const feat of interfaceFeatures(model, blockId)) {
    const rawName = feat.declaredName?.trim() || feat.declaredShortName?.trim();
    if (!rawName) continue;
    // FMI variable names must be unique; suffix collisions deterministically.
    let name = rawName;
    let i = 2;
    while (seen.has(name)) name = `${rawName}_${i++}`;
    seen.add(name);

    const type = fmiTypeOf(model, feat);
    const causality = causalityOf(feat);
    const variability = variabilityOf(type, causality);
    // FMI 3.0: outputs are calculated (no start); parameter & input REQUIRE a
    // start (fall back to a type default); a local carries a start only when the
    // feature has a value, and then needs an explicit initial="exact".
    const withheld = causality !== 'output' && withholdsStart(model, feat);
    let start = causality === 'output' || withheld ? undefined : startOf(model, feat, type);
    // Not the type's default as a value: the model states none (or none this reads), so a co-simulation holds none.
    const startDefaulted = start === undefined && !withheld && (causality === 'parameter' || causality === 'input');
    if (start === undefined && (causality === 'parameter' || causality === 'input')) {
      start = defaultStart(type);
    }
    // The start FMI requires, in place of one the model does not state: marked, and said so in the description.
    const startWithheld = withheld && (causality === 'parameter' || causality === 'input');
    const initial = causality === 'local' && start !== undefined ? ('exact' as const) : undefined;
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
    .replace(/"/g, '&quot;');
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
    if (v.start !== undefined) attrs.push(`start="${xmlEscape(v.start)}"`);
    if (v.unit) attrs.push(`unit="${xmlEscape(v.unit)}"`);
    lines.push(`    <${v.type} ${attrs.join(' ')}/>`);
  }
  lines.push('  </ModelVariables>');

  // ModelStructure: every output is an Output and an initial unknown.
  const outputs = variables.filter((v) => v.causality === 'output');
  lines.push('  <ModelStructure>');
  for (const v of outputs) lines.push(`    <Output valueReference="${v.valueReference}"/>`);
  for (const v of outputs) lines.push(`    <InitialUnknown valueReference="${v.valueReference}"/>`);
  lines.push('  </ModelStructure>');

  lines.push('</fmiModelDescription>');

  return { modelName, modelIdentifier, variables, units, xml: lines.join('\n') + '\n' };
}
