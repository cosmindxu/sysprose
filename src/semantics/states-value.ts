/**
 * IS A FEATURE A VALUE, a number, a text or a structure of such, AND NO THING?
 *
 * The word before a name does not say it. `attribute :>> lim = 5.0;` and `:>> lim = 5.0;` state the same limit, and `lim : Real = 5.0;` is a
 * constant of a package as `attribute lim : Real = 5.0;` is. What a feature is comes from what it is of: what it redefines or subsets, and
 * its type. Asked by the kind of the element, the form without the word was no limit, no constant and no number of anything.
 */
import type { ElementRecord, Model } from '@core/index';
import { isUsage } from '@core/index';
import { resolveFullName } from './bind';
import { generalizationsOf } from './inheritance';

const VALUES = /^(?:Attribute|Enumeration|DataType)/;

/** Is `el` a feature that states a value, or a structure of values, whatever word it is written with? */
export function statesValue(model: Model, el: ElementRecord, on: ReadonlySet<ElementRecord> = new Set()): boolean {
  if (el.eClass !== 'ReferenceUsage') return isUsage(el.eClass) && VALUES.test(el.eClass);
  // Written with `ref`, with a direction or with no word at all, it is what it is of.
  const line = generalizationsOf(model, el.id);
  const kinds = line.filter((g) => g.eClass !== 'ReferenceUsage');
  if (kinds.length > 0) return kinds.some((g) => VALUES.test(g.eClass));
  // One of nothing is what it is given: a number, or what the name of another stands for.
  const given = [el, ...line].find((g) => g.attrs.value !== undefined);
  if (given === undefined || on.has(given)) return false;
  const named = typeof given.attrs.value === 'string' && /^[\w:.]+$/.test(given.attrs.value) ? resolveFullName(model, given.attrs.value.replaceAll('.', '::'), given.ownerId) : undefined;
  return named === undefined || statesValue(model, named, new Set([...on, given]));
}
