/**
 * What the four readers say of each constraint of a small model: the check, the numeric reader and both proof engines.
 */
import { ModelApi } from '../../src/api/sdk';
import { verifyModel } from '../../src/api/verification';
import { checkConstraintsNumeric } from '../../src/semantics/solver';
import { loadModelText } from '../../src/text/load';

export type Truth = 'T' | 'F' | '-';
const truthOf = (word: string): Truth => (/^(satisfied|proved|holds-at-values|holds-at-default|holds)$/.test(word) ? 'T' : /^(violated|refuted)$/.test(word) ? 'F' : '-');

export interface Read {
  /** By the constraint and the usage it is read in, `F::low in assy::i`: what each reader says, `check numeric smt literal`. */
  rows: Map<string, string>;
  why: Map<string, string>;
  /** The rows the check has. A proof may have one for a part of which the check says nothing else than of the type. */
  checked: Set<string>;
}

export async function read(body: string): Promise<Read> {
  const text = `package M { private import ScalarValues::*; port def NP { attribute dia : Real default = 1.0; } port def OP { attribute dia : Real; }\n${body}\n}`;
  const { model } = await loadModelText(text, { fileName: 'm.sysml' });
  if (!model) throw new Error('no model');
  const said = new Map<string, Truth[]>();
  const why = new Map<string, string>();
  const checked = new Set<string>();
  const put = (row: string, reader: number, word: string, reason?: string): void => {
    const key = row.replace(/\bM::/g, '');
    const at = said.get(key) ?? ['-', '-', '-', '-'];
    at[reader] = truthOf(word);
    said.set(key, at);
    if (reader === 0) checked.add(key);
    if (truthOf(word) === '-' && reason !== undefined) why.set(key, `${why.get(key) ?? ''}${reason}\n`);
  };
  for (const [reader, engine] of [[2, 'smt'], [3, 'literal']] as const) {
    for (const r of (await verifyModel(model, { engine })).results) put(r.clause.qualifiedName, reader, r.claim, r.detail);
  }
  for (const c of new ModelApi(model).checkConstraints()) {
    put(model.qualifiedName(c.id), 0, c.result, c.message);
    for (const i of c.instances ?? []) put(`${model.qualifiedName(c.id)} in ${model.qualifiedName(i.contextId)}`, 0, i.result);
  }
  for (const c of checkConstraintsNumeric(model)) {
    const [of, at] = c.id.split('@');
    put(`${model.qualifiedName(of!)}${at === undefined ? '' : ` in ${model.qualifiedName(at)}`}`, 1, c.result);
  }
  return { rows: new Map([...said].map(([k, v]) => [k, v.join('')])), why, checked };
}

/** Every reader of {@link read} says the same. */
export const EVERY: Record<Truth, string> = { T: 'TTTT', F: 'FFFF', '-': '----' };
