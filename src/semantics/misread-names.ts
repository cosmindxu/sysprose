/**
 * Is what a name leads to another thing than the one whose value is read by it? Of a relation the account asks that ({@link ./account},
 * A3); of a name that is asked by itself, a cell of a link budget or the measure of `bounds`, it is asked here, as a relation that
 * reads it where it stands.
 */
import type { ElementId, Model } from '@core/index';
import { misread } from './account';
import { obligationsOf, type Obligation } from './obligations';

/** Why one of `names`, each written in `at`, is read otherwise than what it names is; `undefined` where none is. */
export function misreadNames(model: Model, names: readonly { at: ElementId | null; text: string }[]): string | undefined {
  // A model of its own: what is asked is a statement of it.
  const reading = model.clone();
  for (const [i, { at, text }] of names.entries()) reading.create('ConstraintUsage', { ownerId: at, declaredName: `the cell ${i}`, attrs: { declares: 'constraint', expression: `(${text}) == (${text})` } });
  const isNew = (r: Obligation): boolean => !model.has(r.instance?.baseId ?? r.element.id);
  const its = obligationsOf(reading, {}, true);
  const why = misread(reading, its);
  return its.filter(isNew).map((r) => why.get(r.element.id)).find((w) => w !== undefined);
}
