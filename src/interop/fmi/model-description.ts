/**
 * Generate an FMI 3.0 `modelDescription.xml` from a SysML v2 block (a part
 * definition/usage), mapping its interface to FMI model variables.
 *
 * Mapping (SysML → FMI):
 *  - the block itself           → the FMU model (modelName / modelIdentifier);
 *  - a feature's `attrs.direction` `in`/`out`  → causality `input`/`output`;
 *    `inout` → `local` (FMI has no bidirectional causality);
 *  - a directionless AttributeUsage → `parameter` where the block states it as a number, or where nothing gives it a value; one
 *    whose value comes from other features, by a formula, a binding or an asserted equation, is no value to set:
 *    `calculatedParameter`, or `local` where an input is among them, with `initial="approx"`;
 *  - a directionless PortUsage      → `local`;
 *  - what the block inherits is its own too, at the value it has in the block ({@link valuesIn});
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
import { valuesAtStart, inItsNames, writtenModel } from '@semantics/path-values';
import { statedBy } from '@semantics/connected-ends';
import { type AttrValue, type ElementId, type ElementRecord, type Model } from '@core/index';
import { valuesIn, type BlockValue } from '@semantics/block-values';
import { contradictedDefinitions, defaultGivesWayIn, definingEquationsFor, equationText, readsContradictedDefinition, relationNamesOf, sharedDefinitions } from '@semantics/defining-equation';
import { effectiveFeatures, effectiveNameOf, generalizationsOf, inheritedNameClashes, redefinedClosure } from '@semantics/inheritance';
import { runScope } from '@semantics/run-scope';
import { storageScaleOf } from '@semantics/relations';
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

/** The description of a variable that comes from others and has no `start`, because this tool works out no value for it in the block. */
export const NO_START_NOTE = 'no start: it comes from other features, and this tool works out no value for it here';

/** A value as an FMI `start` string for the given type, or undefined. */
function startOf(read: BlockValue | undefined, type: FmiType): string | undefined {
  const v = read?.value;
  if (type === 'Boolean') return v === true ? 'true' : v === false ? 'false' : undefined;
  if (type === 'String') return typeof v === 'string' ? v : undefined;
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
  if (type !== 'Int64') return String(read!.whole ?? v);
  // An Int64 start is a whole number of 64 bits: 4 is not the 3.5 that `n : Integer = 7 / 2` is, and one past 2^53 is known by its digits only.
  const whole = read!.whole ?? (Number.isSafeInteger(v) ? BigInt(v) : undefined);
  return whole === undefined || BigInt.asIntN(64, whole) !== whole ? undefined : String(whole);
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
 * `attribute :>> tire.moment = 200;` is of the tire, not of what has it: it has no name of its own, and all it redefines is in a part. The
 * reading writes such a path in another way, or not at all where it is not followed, so the model as written is asked too.
 */
function isOfAPart(model: Model, f: ElementRecord): boolean {
  if (f.ownerId === null || f.declaredName !== undefined || f.declaredShortName !== undefined) return false;
  const asWritten = writtenModel(model);
  const m = asWritten.has(f.id) ? asWritten : model;
  // Followed, the path stands in the part itself in the reading, and is a feature of that.
  if (m.get(f.id)?.ownerId !== f.ownerId) return false;
  const redefinitions = m.relationshipsFrom(f.id).filter((r) => r.eClass === 'Redefinition');
  const line = new Set([f.ownerId, ...generalizationsOf(m, f.ownerId).map((g) => g.id)]);
  // `part e { attribute z; } attribute :>> e.z = 5;` is kept as a redefinition of that `z`, with no path.
  const isInAPart = (id: string | undefined): boolean => {
    const owner = id === undefined ? undefined : m.get(id)?.ownerId;
    return typeof owner === 'string' && !line.has(owner) && m.ancestors(owner).some((a) => line.has(a.id));
  };
  return redefinitions.length > 0 && redefinitions.every((r) => typeof r.attrs.chain === 'string' || isInAPart(r.target?.[0]));
}

/**
 * Interface features of a block: its Attribute/Port usages, and its directed reference features (a keyword-less
 * `in x : Real;` is a ReferenceUsage with a direction, SysML v2 §8.2.2.6 DefaultReferenceUsage), those it inherits included.
 */
function interfaceFeatures(model: Model, blockId: ElementId): ElementRecord[] {
  return effectiveFeatures(model, blockId).filter(
    (c) =>
      c.attrs.isLibrary !== true &&
      !isOfAPart(model, c) &&
      (c.eClass === 'AttributeUsage' ||
        c.eClass === 'PortUsage' ||
        (c.eClass === 'ReferenceUsage' && c.attrs.isEnd !== true && (kindOf(model, c) !== 'ReferenceUsage' || directionOf(model, c) !== undefined))),
  );
}

/** Is it a port with features of its own? Such a port is no number, and what it carries is not in the description. */
const isStructured = (model: Model, f: ElementRecord): boolean =>
  kindOf(model, f) === 'PortUsage' && effectiveFeatures(model, f.id).some((g) => g.attrs.isLibrary !== true);

/** The element that states `f` as a number in the block, a formula that reads no name included; none where a binding or an equation holds there. */
function numberStatedFor(model: Model, blockId: ElementId, f: ElementRecord): ElementRecord | undefined {
  const by = standingStatement(model, blockId, f);
  return by === undefined || readsNames(by) ? undefined : by;
}

const readsNames = (f: ElementRecord): boolean => typeof f.attrs.value === 'string' && !writesLiteral(f) && relationNamesOf(f.attrs.value).length > 0;

/** What is written as the value of `f`, on it or on what it redefines, unless it is a default that gives way in the block. */
function standingStatement(model: Model, blockId: ElementId, f: ElementRecord): ElementRecord | undefined {
  const by = statedBy(model, f);
  return by === undefined || defaultGivesWayIn(model, by, sharedDefinitions(model).instanceNameOf(blockId)) ? undefined : by;
}

/** The values the features of a block have in it, and which of them come from others. */
interface Read {
  values: ReadonlyMap<ElementId, BlockValue>;
  /** From an input of the block, or from the rest alone. */
  worked: ReadonlyMap<ElementId, 'input' | 'parameters'>;
}

/**
 * The one rule: a value is what the tool reads for the feature in the block ({@link valuesIn}), and it is the block's to set only where
 * the block states it as a number. One without a value may be set where nothing holds it to others, or where the others have a value only
 * once it has one; the tool is asked that too, with a value given to those that have none.
 */
function readBlock(model: Model, blockId: ElementId, features: readonly ElementRecord[]): Read {
  const values = new Map(valuesIn(model, blockId, features));
  const scope = runScope(model, blockId);
  const inputs = features.filter((f) => ['in', 'inout'].includes(directionOf(model, f) as string));
  const rests = new Map<ElementId, ReadonlySet<ElementId>>();
  const restsOn = (f: ElementRecord): ReadonlySet<ElementId> => {
    let on = rests.get(f.id);
    if (on === undefined) {
      const line = lineOf(model, f);
      const all = new Set(line.flatMap((g) => [...scope.rests(g).on]));
      for (const g of line) all.delete(g.id);
      rests.set(f.id, (on = all));
    }
    return on;
  };
  const restsOnAny = (f: ElementRecord, others: readonly ElementRecord[]): boolean =>
    others.some((g) => g !== f && lineOf(model, g).some((h) => restsOn(f).has(h.id)));
  const comes: ElementRecord[] = [];
  const given = new Map<ElementId, Record<string, AttrValue> | null>();
  let open: ElementRecord[] = [];
  for (const f of features) {
    const free = directionOf(model, f) === undefined;
    const by = standingStatement(model, blockId, f);
    const read = values.get(f.id);
    if (by !== undefined && read === undefined && writesLiteral(by) && contradictedDefinitions(model).failed !== undefined) values.set(f.id, { value: by.attrs.value });
    if (free && (by === undefined ? read !== undefined : readsNames(by) || isAnother(read?.value, by))) comes.push(f);
    else if (by === undefined && read === undefined) {
      // Two numbers for one (`L == 50` and `L == 60`) are none, whatever else is tied to it.
      if (free && equationsOf(model, f).some((e) => relationNamesOf(e).length === 1)) continue;
      if (free && restsOn(f).size > 0) open.push(f);
      else if (!free || kindOf(model, f) === 'AttributeUsage') given.set(f.id, someValue(model, f));
    }
  }
  // `v == w + q` says what v is: v is the last of them to be given a value.
  const isSaid = (f: ElementRecord): boolean => equationsOf(model, f).length > 0;
  const namesOneOf = (equation: string, f: ElementRecord, others: readonly ElementRecord[]): boolean => {
    const named = new Set(relationNamesOf(equation).map((n) => scope.feature(n)?.id));
    return others.some((g) => g !== f && lineOf(model, g).some((h) => named.has(h.id)));
  };
  open = [...open.filter((f) => !isSaid(f)), ...open.filter(isSaid)];
  while (open.length > 0) {
    const then = valuesIn(model, blockId, open, given);
    comes.push(...open.filter((f) => then.has(f.id)));
    open = open.filter((f) => !then.has(f.id));
    // One held to none but those that are settled is settled too: it comes from them, and the tool cannot say what it is.
    const isOpen = (id: ElementId): boolean => open.some((g) => lineOf(model, g).some((h) => h.id === id));
    const isHeld = (f: ElementRecord): boolean =>
      !restsOnAny(f, open) ||
      equationsOf(model, f).some((e) => !namesOneOf(e, f, open)) ||
      lineOf(model, f).some((g) => boundTo(model, g.id, new Map()).some((id) => !isOpen(id)));
    for (let held = open.filter(isHeld); held.length > 0; held = open.filter(isHeld)) {
      comes.push(...held);
      open = open.filter((f) => !held.includes(f));
    }
    const next = open.shift();
    if (next !== undefined) given.set(next.id, someValue(model, next));
  }
  const near = comes.filter((f) => restsOnAny(f, inputs));
  // One that has its value while the inputs have none does not come from them.
  for (const f of inputs) given.set(f.id, null);
  const without = near.length === 0 ? new Map() : valuesIn(model, blockId, near, given);
  return { values, worked: new Map(comes.map((f) => [f.id, near.includes(f) && !without.has(f.id) ? 'input' : 'parameters'])) };
}

/** The asserted equations that say what `f` is. */
const equationsOf = (model: Model, f: ElementRecord): string[] =>
  lineOf(model, f).flatMap((g) => (g.ownerId === null ? [] : definingEquationsFor(model, g.ownerId, effectiveNameOf(model, g) ?? '').map(equationText)));

/** Is `v`, in coherent SI, another number than the one `by` writes? */
function isAnother(v: unknown, by: ElementRecord): boolean {
  const { value, unit } = by.attrs;
  if (typeof v !== 'number' || typeof value !== 'number') return false;
  const written = typeof unit === 'string' ? resolveUnit(unit) : undefined;
  const si = written === undefined ? value : value * written.factorToSI + (written.offsetSI ?? 0);
  return Math.abs(v - si) > 1e-9 * Math.max(Math.abs(v), Math.abs(si));
}

/** A value for `f`, to see what comes from it. */
function someValue(model: Model, f: ElementRecord): Record<string, AttrValue> {
  const type = fmiTypeOf(model, f);
  if (type === 'Boolean') return { value: true };
  if (type === 'String') return { value: '"x"' };
  const unit = unitOf(model, f.id, new Map());
  return { value: type === 'Int64' ? 3 : 3.0625, ...(unit === undefined ? {} : { unit }) };
}

/** A value in coherent SI, in `unit`: as `by` writes it, where that is in the unit too. */
function inUnit(read: BlockValue | undefined, unit: string | undefined, by: ElementRecord | undefined): BlockValue | undefined {
  if (typeof read?.value !== 'number') return read;
  if (typeof by?.attrs.value === 'number' && by.attrs.unit === unit) return { ...read, value: by.attrs.value };
  const u = unit === undefined ? undefined : resolveUnit(unit);
  if (u === undefined || (u.factorToSI === 1 && !u.offsetSI)) return read;
  // The conversion and its way back leave a last digit of their own.
  return { value: Number(((read.value - (u.offsetSI ?? 0)) / u.factorToSI).toPrecision(15)) };
}

/**
 * Build the FMI variables for a block, assigning sequential value references.
 */
export function fmiVariablesOf(model: Model, blockId: ElementId): FmiVariable[] {
  if (hasOtherNames(model)) return inItsNames(model, fmiVariablesOf, blockId);
  model = valuesAtStart(model);
  const out: FmiVariable[] = [];
  const features = interfaceFeatures(model, blockId);
  const memo: DerivationMemo = new Map();
  let vr = 0;
  const seen = new Set<string>();
  const { values, worked } = readBlock(model, blockId, features);
  for (const feat of features) {
    const rawName = nameIn(model, feat)?.trim() || feat.declaredShortName?.trim();
    if (!rawName || isStructured(model, feat)) continue;
    // FMI variable names must be unique; suffix collisions deterministically.
    let name = rawName;
    let i = 2;
    while (seen.has(name)) name = `${rawName}_${i++}`;
    seen.add(name);

    const type = fmiTypeOf(model, feat);
    const from = worked.get(feat.id);
    const causality = from === undefined ? causalityOf(model, feat) : from === 'input' ? 'local' : 'calculatedParameter';
    const variability = variabilityOf(type, causality);
    const unit = type === 'Float64' ? unitOf(model, feat.id, memo) : undefined;
    const stated = from === undefined ? numberStatedFor(model, blockId, feat) : undefined;
    // FMI 3.0: outputs are calculated (no start); parameter & input REQUIRE a
    // start (fall back to a type default); a local carries a start only when the
    // feature has a value, and then needs an explicit initial="exact".
    let start = causality === 'output' ? undefined : startOf(inUnit(values.get(feat.id), unit, stated), type);
    const withheld = start === undefined && causality !== 'output' && withholdsStart(model, feat);
    // Not the type's default as a value: the model states none (or none this reads), so a co-simulation holds none.
    const startDefaulted = start === undefined && !withheld && (causality === 'parameter' || causality === 'input');
    if (start === undefined && (causality === 'parameter' || causality === 'input')) {
      start = defaultStart(type);
    }
    // The start FMI requires, in place of one the model does not state: marked, and said so in the description.
    const startWithheld = withheld && (causality === 'parameter' || causality === 'input');
    const initial = start === undefined ? undefined : from !== undefined ? ('approx' as const) : causality === 'local' ? ('exact' as const) : undefined;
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
        [feat.declaredShortName, startWithheld ? START_WITHHELD_NOTE : startDefaulted ? START_DEFAULTED_NOTE : from !== undefined && start === undefined ? NO_START_NOTE : undefined]
          .filter(Boolean)
          .join('; ') || undefined,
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

/** The name of what has `f`. */
function ownerIn(model: Model, f: ElementRecord): string {
  const owner = f.ownerId === null ? undefined : model.get(f.ownerId);
  return (owner && nameIn(model, owner)) ?? 'the block';
}

/** What a reader of the variables must be told: which of the block they leave out, and which have a name the model does not give them. */
function remarks(model: Model, blockId: ElementId, variables: readonly FmiVariable[]): string[] {
  const renamed = variables.flatMap((v) => {
    const f = model.require(v.featureId);
    const name = nameIn(model, f)?.trim();
    return name === undefined || name === v.name ? [] : [`The variable ${v.name} is the ${name} of ${ownerIn(model, f)}: no two variables may have one name.`];
  });
  const hidden = [...inheritedNameClashes(model, blockId)].flatMap(([name, [kept, ...others]]) =>
    others.filter((f) => f.attrs.isLibrary !== true).map((f) => `Not in this description: the ${name} of ${ownerIn(model, f)}. The block inherits two, and the variable is the one of ${ownerIn(model, kept!)}.`),
  );
  return [...leftOut(model, blockId), ...hidden, ...renamed];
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
  model = valuesAtStart(model);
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
