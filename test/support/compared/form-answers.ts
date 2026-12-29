/**
 * What the readers say of constraints over sums, parameters, each of several parts and the ends of an interface, against
 * ../independent/form-models: the check of constraints, the numeric one, and both proof engines.
 *
 * An answer the text gives and a reader does not is counted as well (`lost`), by reader and form: a reader that says nothing is
 * never wrong, and would pass.
 */
import { ModelApi } from '../../../src/api/sdk';
import { verifyModel } from '../../../src/api/verification';
import type { Model } from '../../../src/core';
import { checkConstraintsNumeric } from '../../../src/semantics/solver';
import { drawForms, type DrawnForms, type Wanted } from '../independent/form-models';
import { Tally, loaded, packageOf, seedOf, type Compared, type Seeds } from './compared';

const READERS = ['check', 'numeric', 'smt', 'literal'] as const;
type Reader = (typeof READERS)[number];
interface Said { reader: Reader; constraint: string; at: string | null; truth: 'true' | 'false' | 'open'; raw: string }

const word = (raw: string): Said['truth'] => (/^(satisfied|holds|proved|holds-at-values|holds-at-default)$/.test(raw) ? 'true' : /^(violated|refuted)$/.test(raw) ? 'false' : 'open');

export async function ask(model: Model): Promise<Said[]> {
  const said: Said[] = [];
  for (const engine of ['smt', 'literal'] as const) {
    for (const r of (await verifyModel(model, { engine })).results) {
      const [constraint, at] = r.clause.qualifiedName.split(' in ');
      said.push({ reader: engine, constraint: constraint!, at: at ?? null, truth: word(r.claim), raw: r.claim });
    }
  }
  const name = (id: string): string => model.qualifiedName(id.split('@')[0]!);
  for (const c of new ModelApi(model).checkConstraints()) {
    said.push({ reader: 'check', constraint: name(c.id), at: null, truth: word(c.result), raw: c.result });
    for (const i of c.instances ?? []) said.push({ reader: 'check', constraint: name(c.id), at: model.qualifiedName(i.contextId), truth: word(i.result), raw: i.result });
  }
  for (const c of checkConstraintsNumeric(model)) {
    const at = c.id.split('@')[1];
    said.push({ reader: 'numeric', constraint: name(c.id), at: at === undefined ? null : model.qualifiedName(at), truth: word(c.result), raw: c.result });
  }
  return said;
}

function judge(seed: number, drawn: DrawnForms, said: readonly Said[], tally: Tally): void {
  const p = packageOf(seed);
  const answered = new Set<string>();
  const key = (w: Wanted, r: Reader): string => `${r} ${w.constraint} ${w.at[0] ?? ''}`;
  for (const s of said) {
    if (s.truth === 'open') { tally.open(`${s.reader}: open`); continue; }
    const where = `${s.reader} ${s.constraint}${s.at === null ? '' : ` in ${s.at}`} says ${s.raw}`;
    const want = drawn.wants.find((w) => `${p}::${w.constraint}` === s.constraint && (s.at === null ? w.at.length === 0 : w.at.some((a) => `${p}::${a}` === s.at)));
    if (want?.truth === 'open' && s.truth === 'false' && s.reader === 'smt') { tally.bump('smt: a value found for what has none, not compared'); continue; }
    if (want?.truth === 'open' && s.reader === 'numeric') { tally.bump('numeric: answered at a value it solved for, not compared'); continue; }
    tally.definite(`${s.reader}: definite`);
    if (want === undefined) tally.wrong(seed, 'A READING THE TEXT HAS NOT', where, drawn.text);
    else if (want.truth !== s.truth) tally.wrong(seed, `${want.form.toUpperCase()}: WRONG`, `${where}, and it is ${want.truth}`, drawn.text);
    else answered.add(key(want, s.reader));
  }
  for (const w of drawn.wants) {
    if (w.truth === 'open' || w.same) continue;
    // One answer given under two names is one answer, and what the text leaves open needs none.
    if (w.truth === 'none' || (w.mayBeOpen === 'all' && w.constraint.includes('«'))) continue;
    for (const r of READERS) {
      const declared = drawn.wants.find((o) => o.constraint === w.constraint && o.at.length === 0);
      const has = answered.has(key(w, r)) || (w.asDeclared === true && declared !== undefined && answered.has(key(declared, r)));
      const word = has ? 'answered' : w.mayBeOpen === 'all' || w.mayBeOpen === r || (w.mayBeOpen === 'proofs' && (r === 'smt' || r === 'literal')) ? 'open by a rule' : 'lost';
      tally.bump(`${w.form}, ${w.at.length === 0 ? 'declared' : 'in a part'}, ${r}: ${word}`);
    }
  }
}

export async function compareForms(seeds: Seeds, form: (seed: number) => DrawnForms = drawForms): Promise<Compared> {
  const tally = new Tally('forms');
  const draw = (seed: number): DrawnForms => {
    const drawn = form(seed);
    return { ...drawn, text: `private import NumericalFunctions::sum; private import ControlFunctions::forAll;\n${drawn.text}` };
  };
  for await (const { model, drawn } of loaded(seeds, 40, draw, tally)) {
    const by = new Map<number, Said[]>();
    for (const s of await ask(model)) { const seed = seedOf(s.constraint); by.set(seed, [...(by.get(seed) ?? []), s]); }
    for (const [seed, d] of drawn) judge(seed, d, by.get(seed) ?? [], tally);
  }
  return tally.result;
}
