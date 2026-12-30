/**
 * The values the features of one block have IN it: a feature it inherits is read as the block reads it, `z = i.v` at the v the part i
 * has here, and not at the one it has where z is written. Nothing is worked out here: the check is asked what it reads under the name in
 * the block ({@link checkedRead}), and the table what a feature written there as `= name` is ({@link evaluateFeatureValues}).
 */
import type { AttrValue, ElementId, ElementRecord, Model } from '@core/index';
import { checkedHolds, checkedRead, evaluateFeatureValues } from './evaluate-model';
import { isStringLiteral } from '@core/strings';
import { readsContradictedDefinition, sharedDefinitions } from './defining-equation';
import { exprRef } from './expr';
import { effectiveNameOf, inheritedNameClashes, redefinedClosure } from './inheritance';
import { pathValuesNested, writtenModel } from './path-values';
import { storageScaleOf } from './relations';
import { runScope } from './run-scope';
import { DIMENSIONLESS, dimEqual, siSymbolOf } from './units';

/** What is said of a feature in the place of what the model says: a value for one that has none, or `null` for no value. */
export type Given = ReadonlyMap<ElementId, Record<string, AttrValue> | null>;

export interface BlockValue {
  /** In coherent SI where it is a quantity. */
  readonly value: unknown;
  /** The whole number it is, where a number of this program may be rounded. */
  readonly whole?: bigint;
}

const NO_VALUE = { value: undefined, defaultValue: undefined, initialValue: undefined, valueText: undefined, unit: undefined };

/** The value of each of `features` in the block; none for one that the tool reads none for. */
export function valuesIn(model: Model, blockId: ElementId, features: readonly ElementRecord[], given: Given = new Map()): Map<ElementId, BlockValue> {
  if (features.length === 0) return new Map();
  // What is written is said again with more in it, and then read: a reading is not read a second time.
  const from = writtenModel(model);
  const copy = from.clone();
  for (const [id, attrs] of given) {
    const f = copy.get(id);
    if (f === undefined) continue;
    if (attrs === null) for (const g of [f, ...redefinedClosure(copy, f)]) copy.setAttrs(g.id, NO_VALUE);
    else if (f.ownerId === blockId) copy.setAttrs(id, { ...NO_VALUE, ...attrs });
    else redefinedIn(copy, blockId, f, { attrs });
  }
  const names = sharedDefinitions(copy).scope(blockId, 'all');
  const clashing = inheritedNameClashes(copy, blockId);
  const named: [ElementId, string][] = [];
  const nameless: ElementRecord[] = [];
  for (const { id } of features) {
    const f = copy.get(id);
    const name = f && effectiveNameOf(copy, f);
    if (f === undefined || name === undefined) continue; // the reading alone has it
    const meant = names.get(name);
    const isIt = meant === f.id || given.has(f.id) || redefinedClosure(copy, f).some((g) => g.id === meant);
    const isHidden = f.ownerId !== blockId && f.attrs.visibility === 'private';
    if (isIt && !isHidden && !clashing.has(name)) named.push([f.id, name]);
    else nameless.push(f);
  }
  const out = readUnder(copy, blockId, named);
  // One the block cannot name, private or one of two of a name, is read under a name of its own: apart, for it takes the other out of the way.
  for (const f of nameless) {
    const apart = from.clone();
    const name = `${f.id}~here`;
    redefinedIn(apart, blockId, f, { declaredName: name });
    for (const [id, value] of readUnder(apart, blockId, [[f.id, name]])) out.set(id, value);
  }
  return out;
}

function readUnder(copy: Model, blockId: ElementId, named: readonly (readonly [ElementId, string])[]): Map<ElementId, BlockValue> {
  const probes = named.map(([, name]) => copy.create('AttributeUsage', { ownerId: blockId, attrs: { value: exprRef(name) } }).id);
  // What is written in the block itself has its own row in the table too.
  const table = evaluateFeatureValues(copy, [...probes, ...named.map(([id]) => id).filter((id) => copy.get(id)?.ownerId === blockId)]);
  const read = pathValuesNested(copy);
  const scope = runScope(read, blockId);
  const out = new Map<ElementId, BlockValue>();
  const isRefused = (name: string): boolean => checkedRead(read, blockId, name).refused;
  const refusals = named.filter(([, name]) => isRefused(name)).map(([id]) => id);
  // Two asserted equations with a value each give none, to it and to what is worked out from it; a number written on it is its own.
  const isTorn = (id: ElementId): boolean => {
    const { value } = read.require(id).attrs;
    return typeof value !== 'number' && typeof value !== 'boolean' && !(typeof value === 'string' && isStringLiteral(value)) && readsContradictedDefinition(read, id);
  };
  // `bind x = w` with two values for w gives x none of them.
  const restsOnRefused = (id: ElementId): boolean => {
    if (refusals.length === 0) return false;
    const { on } = scope.rests(read.require(id));
    return refusals.some((r) => on.has(r));
  };
  named.forEach(([id, name], i) => {
    const { si } = checkedRead(read, blockId, name);
    const value = table.get(probes[i]!) ?? table.get(id) ?? si;
    if (value === undefined || isRefused(name) || isTorn(id) || restsOnRefused(id)) return;
    const isTabled = table.has(probes[i]!) || table.has(id);
    // Where the two do not say the same number, one of them may be in another unit than SI: the check is asked of the quantity.
    const isConfirmed = (): boolean => typeof value === 'number' && checkedHolds(read, blockId, `${exprRef(name)} == ${Number(value.toPrecision(15))}${inSI(read, id)}`);
    if (si !== undefined && !(isTabled && (agree(value, si) || table.get(id) === value)) && !isConfirmed()) return;
    const r = typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value) ? scope.reading(name) : undefined;
    const exact = r !== undefined && 'q' in r ? r.q.exact : undefined;
    out.set(id, exact !== undefined && exact.den === 1n && Number(exact.num) === value ? { value, whole: exact.num } : { value });
  });
  return out;
}

const agree = (a: unknown, b: number): boolean => typeof a === 'number' && Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));

function inSI(model: Model, id: ElementId): string {
  const dimension = storageScaleOf(model, id, new Map())?.dimension ?? DIMENSIONLESS;
  return dimEqual(dimension, DIMENSIONLESS) ? '' : ` [${siSymbolOf(dimension) ?? 'no unit'}]`;
}

function redefinedIn(model: Model, blockId: ElementId, f: ElementRecord, as: { declaredName?: string; attrs?: Record<string, AttrValue> }): void {
  const here = model.create(f.eClass, { ownerId: blockId, ...as });
  model.create('Redefinition', { ownerId: here.id, source: [here.id], target: [f.id] });
}
