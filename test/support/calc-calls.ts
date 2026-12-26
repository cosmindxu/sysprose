/** Reads a package body and says what the reading of it holds: the text each named element is read by, and why a call is not read. */
import type { ElementRecord, Model } from '../../src/core';
import { unreadCalls } from '../../src/semantics/calculation-calls';
import { pathValuesNested } from '../../src/semantics/path-values';
import { loadModelText } from '../../src/text/load';

export const NAMES = 'private import SI::*; private import ISQ::*; private import ScalarValues::*;';

export async function modelOf(body: string): Promise<Model> {
  const { model } = await loadModelText(`package P { ${NAMES} ${body} }`);
  if (!model) throw new Error(`does not load: ${body}`);
  return model;
}

export function named(model: Model, name: string): ElementRecord {
  const hit = model.all().find((e) => e.declaredName === name && e.attrs.isLibrary !== true);
  if (hit === undefined) throw new Error(`no ${name}`);
  return hit;
}

const textOf = (el: ElementRecord): unknown => {
  const text = el.attrs.expression ?? el.attrs.guard ?? el.attrs.condition ?? el.attrs.value;
  return el.attrs.unit === undefined ? text : `${String(text)} [${String(el.attrs.unit)}]`;
};

/** How the element `name` is read, and why where it is not. */
export async function readingOf(body: string, name = 'k'): Promise<{ text: unknown; why: readonly string[] }> {
  const model = await modelOf(body);
  const reading = pathValuesNested(model);
  const { id } = named(model, name);
  return { text: textOf(reading.require(id)), why: unreadCalls(reading, id) };
}
