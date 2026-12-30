/** What each of the four readers of a constraint says of every constraint of a package body, by its path in the package. */
import { ModelApi } from '../../src/api/sdk';
import { verifyModel } from '../../src/api/verification';
import { checkConstraintsNumeric } from '../../src/semantics/solver';
import { modelOf } from './calc-calls';

/** Imports that name the two functions a body may ask of a list. */
export const LISTS = 'private import NumericalFunctions::sum; private import ControlFunctions::forAll;';

/** `T`, `F` or `-` of the check, the numeric check, the proof and the proof at the values, in that order: `TTTT`. */
export async function answers(body: string): Promise<Record<string, string>> {
  const model = await modelOf(`${LISTS} ${body}`);
  const out: Record<string, string[]> = {};
  const path = (q: string): string => q.replace(/^P::/, '').replace(' in P::', ' in ');
  const say = (reader: number, at: string, word: string): void => {
    const to = (out[path(at)] ??= ['-', '-', '-', '-']);
    to[reader] = /^(satisfied|proved|holds-at-values|holds-at-default)$/.test(word) ? 'T' : /^(violated|refuted)$/.test(word) ? 'F' : '-';
  };
  for (const c of new ModelApi(model).checkConstraints()) {
    say(0, model.qualifiedName(c.id), c.result);
    for (const i of c.instances ?? []) say(0, `${model.qualifiedName(c.id)} in ${model.qualifiedName(i.contextId)}`, i.result);
  }
  for (const c of checkConstraintsNumeric(model)) {
    const [id, at] = c.id.split('@');
    say(1, `${model.qualifiedName(id!)}${at === undefined ? '' : ` in ${model.qualifiedName(at)}`}`, c.result);
  }
  for (const [reader, engine] of [[2, 'smt'], [3, 'literal']] as const) for (const r of (await verifyModel(model, { engine })).results) say(reader, r.clause.qualifiedName, r.claim);
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.join('')]));
}
