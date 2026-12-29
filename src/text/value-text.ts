/**
 * A feature value typed outside the Text view — the Value box of Properties, a string an SDK caller gives — read as the
 * parser reads it where the model's text holds it, so that the element is the one its text reads as: the value and its
 * unit apart, a number as a number. The parser reads it, in a declaration that holds nothing else; there is no second
 * reading here.
 */

import type { AttrValue } from '@core/index';
import type { ParseResult } from './types';
import { astToModel } from './langium/map-to-model';
import { unitLexeme } from './serializer';

/** What an element stores of a value. `undefined` takes the attribute off. */
export type ValueAttrs = Record<'value' | 'unit' | 'valueText', AttrValue | undefined>;

/** The declaration `text` is read in, alone: `attribute __value : Real = <text>;`. */
export function parseValueText(text: string): ParseResult {
  return astToModel(`attribute __value : Real = ${text};`);
}

/** The attributes the declaration may leave: the value's own, and its type. More is a text that is more than a value. */
const OF_A_VALUE: ReadonlySet<string> = new Set(['value', 'unit', 'valueText', 'type']);

/** `text` read as one value, or null where the grammar reads no value there, or more than one. */
function readValue(text: string): ValueAttrs | null {
  let read: ParseResult;
  try {
    read = parseValueText(text);
  } catch {
    return null;
  }
  const [el, ...more] = read.model.all();
  if (el === undefined || more.length > 0 || read.diagnostics.some((d) => d.severity === 'error')) return null;
  const { value, unit, valueText } = el.attrs;
  if (value === undefined || Object.keys(el.attrs).some((key) => !OF_A_VALUE.has(key))) return null;
  return { value, unit, valueText };
}

/**
 * What an element stores once `text` is typed as its value, `unit` being the unit it has beside its value and the typed
 * text does not say. A unit typed takes its place; else it stays, written after the text, and the two are read together
 * as the model's text writes them (`k * 3` over `1200 [mm]` is `k * 3 [mm]`, where the unit is the 3's). A text that is
 * no value is kept as typed: it is written back so, and the parse of the model's text says what is wrong with it.
 */
export function typedValueAttrs(text: string, unit?: string): ValueAttrs {
  // An emptied box takes the value away. The unit waits for the next one typed: the box is read at each key.
  if (text.trim() === '') return { value: undefined, unit: unit === '' ? undefined : unit, valueText: undefined };
  const own = readValue(text);
  if (unit === undefined || unit === '') return own ?? { value: text, unit: undefined, valueText: undefined };
  if (own?.unit !== undefined) return own;
  return readValue(`${text} [${unitLexeme(unit)}]`) ?? { value: text, unit, valueText: undefined };
}

/**
 * The attributes a caller gives an element, a value given as text read as if typed. Left alone where the caller gives
 * the unit or the source lexeme too: those are an element's own attributes, not a text.
 */
export function withTypedValue(attrs: Record<string, AttrValue>, unit?: string): Record<string, AttrValue | undefined> {
  if (typeof attrs.value !== 'string' || 'unit' in attrs || 'valueText' in attrs) return attrs;
  return { ...attrs, ...typedValueAttrs(attrs.value, unit) };
}

/**
 * `text` as the condition of a constraint, as the parser reads it in the body of one: `constraint c { <text> }`. Null where
 * it is not one expression there: a syntax error, a member, more than one thing.
 */
export function readConstraintBody(text: string): string | null {
  let read: ParseResult;
  try {
    read = astToModel(`constraint __body {\n${text}\n}`);
  } catch {
    return null;
  }
  const [el, ...more] = read.model.all();
  if (el === undefined || more.length > 0 || read.diagnostics.some((d) => d.severity === 'error')) return null;
  if (Object.keys(el.attrs).some((key) => key !== 'expression')) return null;
  return typeof el.attrs.expression === 'string' && el.attrs.expression !== '' ? el.attrs.expression : null;
}
