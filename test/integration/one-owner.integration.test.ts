/**
 * What is said of one thing is said of that thing, and what is asked of a type is not answered by it.
 *
 * Every answer here is worked out by hand. A model is asked by `verify`, `check` and `consistency`: a word that is wrong for one
 * design of the model is never given, and where a statement cannot be followed the answer is undecided and names it.
 */
import { describe, expect, it } from 'vitest';
import { consistencyReport, verifyModel } from '../../src/api/verification';
import { loadModelText } from '../../src/text/load';

const load = async (body: string) => {
  const { model, report } = await loadModelText(`package P { private import ScalarValues::*; ${body} }`, { fileName: 'p.sysml' });
  expect((report?.diagnostics ?? []).filter((d) => d.severity === 'error')).toEqual([]);
  return model!;
};
/** The answers of `verify`: `r in P::free: refuted`. */
const asked = async (body: string): Promise<Record<string, string>> => {
  const { results } = await verifyModel(await load(body), { engine: 'auto' });
  const short = (name: string): string => name.replaceAll('P::', '').replace(/::«ConstraintUsage»/, '');
  return Object.fromEntries(results.map((r) => [short(r.clause?.qualifiedName ?? r.requirement?.qualifiedName ?? '?'), r.claim]));
};
const consistent = async (body: string): Promise<string[]> => (await consistencyReport(await load(body))).groups.map((g) => g.outcome);

describe('a binding in one part is of that part', () => {
  // x is z + 1 in every C. Only the c of an S has x = y >= 5: there x is at least 5 and z at least 4. A C with z = 0 has x = 1.
  const C = 'part def C { attribute y : Real; attribute z : Real; attribute x : Real = z + 1.0; }';
  const DEFAULT = C.replace('Real = z', 'Real default = z');
  const IN_C = 'part def S { part c : C { bind x = y; assert constraint { y >= 5.0 } } }';
  const BESIDE_C = 'part def S { attribute t : Real; part c : C; bind c.x = t; assert constraint { t >= 5.0 } }';
  const ANY = 'requirement any { subject o : C; require constraint { o.x >= 4.0 } }';
  const HERE = 'requirement here { subject s : S; require constraint { s.c.x >= 5.0 } } requirement z { subject s : S; require constraint { s.c.z >= 4.0 } }';

  it.each([['in it', IN_C], ['beside it', BESIDE_C]])('%s: proved of the part, and not of every one of its type', async (_name, s) => {
    expect(await asked(`${C} ${s} ${ANY} ${HERE}`)).toEqual({ any: 'inconclusive', here: 'proved', z: 'proved' });
  }, 60_000);

  it('over a default, which gives way to it there', async () => {
    const { any, here } = await asked(`${DEFAULT} ${IN_C} ${ANY} ${HERE}`);
    expect({ any, here }).toEqual({ any: 'inconclusive', here: 'proved' });
  }, 60_000);

  it('in a special: of every one of that, and of no other', async () => {
    const special = 'part def D :> C { bind x = y; assert constraint { y >= 5.0 } } requirement d { subject q : D; require constraint { q.x >= 5.0 } }';
    expect(await asked(`${C} ${special} ${ANY}`)).toEqual({ d: 'proved', any: 'inconclusive' });
  }, 60_000);

  it('one report never calls it proved, and refuted in a part', async () => {
    const free = 'part free : C { attribute :>> z = 0.0; } satisfy any by free;';
    expect(await asked(`${C} ${IN_C} ${ANY} ${free}`)).toEqual({ any: 'inconclusive', 'any in free': 'refuted' });
  }, 60_000);

  it('a set of requirements on the type has the designs the part has not', async () => {
    const least = 'requirement low { subject o : C; require constraint { o.x <= 4.0 } }';
    expect(await consistent(`${C} ${IN_C} ${least}`)).toEqual(['consistent']);
  }, 60_000);
});
