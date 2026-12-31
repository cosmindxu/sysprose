/**
 * NEVER BOTH WORDS FOR ONE THING: a relation "proved" of any one of a type is refuted at no place of that type. No reference decides
 * the models here: two answers of the tool that cannot both be right are enough, whatever the right one is.
 */
import { expect, it } from 'vitest';
import { verifyModel } from '../../src/api/verification';
import { loaded, Tally } from '../support/compared/compared';
import { drawEnds, drawForms } from '../support/independent/form-models';
import { drawSpecials } from '../support/independent/linear-designs';

const FROM = Number(process.env.INDEPENDENT_FROM ?? 1);

// The package a place is named in, P17, is that of its seed.
it.each<[string, (seed: number) => { text: string }, number]>([
  ['ends of connections', drawEnds, 80],
  ['forms of a value', drawForms, 40],
  ['definitions and what specialises them', drawSpecials, 40],
])('%s', async (_name, draw, count) => {
  const [both, places]: [string[], Set<string>] = [[], new Set()];
  const tally = new Tally('proofs');
  for await (const { model } of loaded({ from: FROM, count }, 10, draw, tally)) {
    const { results } = await verifyModel(model, { engine: 'smt' });
    const wordOf = new Map(results.map((r) => [r.clause.qualifiedName, r.claim]));
    for (const { clause: { qualifiedName: place }, claim } of results) {
      const relation = place.split(' in ')[0]!;
      if (relation === place || wordOf.get(relation) === undefined) continue;
      places.add(place);
      if (claim === 'refuted' && wordOf.get(relation) === 'proved') both.push(place);
    }
  }
  expect(both).toEqual([]);
  expect(tally.result.leftOut).toEqual([]);
  // The question is put at all: places of a relation asked of its type too.
  expect(places.size).toBeGreaterThan(count / 2);
  // Eighty models take three minutes on a busy machine: the limit is there for a run that hangs.
}, 600_000);
