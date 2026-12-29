/**
 * `requirements` and `trace` against ../independent/coverage-models: no link the text does not state, and none said not to be there
 * that it does.
 *
 * The reports say that they list links and decide nothing, so what follows from a link of another requirement is counted, and its
 * absence is no fault.
 */
import { requirementSatisfaction, traceabilityMatrix } from '../../../src/api/analytics';
import type { Model } from '../../../src/core';
import { buildRequirementsTable } from '../../../src/diagram/requirements-table';
import { drawCoverage, type Relation } from '../independent/coverage-models';
import { Tally, loaded, packageOf, seedOf, type Compared, type Seeds } from './compared';

const RELATIONS: Relation[] = ['satisfied', 'verified', 'derived'];
const KINDS: Record<Relation, string[]> = { satisfied: ['Satisfy', 'SatisfyRequirementUsage'], verified: ['Verify'], derived: ['Derive'] };
const COLUMN: Record<Relation, string> = { satisfied: 'satisfiedBy', verified: 'verifiedBy', derived: 'derivedFrom' };

/** What each report links to a requirement, by its name and the relation. */
function ask(model: Model): { reader: 'requirements' | 'trace'; relation: Relation; links: Map<string, string[]> }[] {
  const name = (id: string): string => model.qualifiedName(id);
  const links = (rows: [string, string[]][]): Map<string, string[]> => new Map(rows);
  const table = buildRequirementsTable(model).rows;
  const status = links(requirementSatisfaction(model).requirements.map((r) => [name(r.requirement.id), r.satisfiers.map((s) => name(s.id))]));
  return RELATIONS.flatMap((relation) => {
    const edges = new Map<string, string[]>();
    // The axes `trace` takes with neither `--from` nor `--to`: every kind the relation links.
    const ends = model.all().filter((e) => KINDS[relation].includes(e.eClass) && e.attrs.isLibrary !== true);
    const kinds = (ids: (string | undefined)[]): string[] => [...new Set(ids.flatMap((id) => (id === undefined ? [] : [model.get(id)!.eClass as string])))];
    for (const from of kinds(ends.flatMap((e) => e.source ?? []))) for (const to of kinds(ends.flatMap((e) => e.target ?? []))) for (const kind of KINDS[relation]) {
      for (const l of traceabilityMatrix(model, from, to, kind).links) edges.set(name(l.to), [...(edges.get(name(l.to)) ?? []), name(l.from)]);
    }
    return [
      { reader: 'requirements' as const, relation, links: relation === 'satisfied' ? status : links(table.map((r) => [name(r.id), r.refs[COLUMN[relation]]!.map((x) => name(x.targetId))])) },
      { reader: 'trace' as const, relation, links: edges },
    ];
  });
}

export async function compareCoverage(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('coverage');
  for await (const { model, drawn } of loaded(seeds, 40, drawCoverage, tally)) {
    const said = ask(model);
    const listed = new Set(buildRequirementsTable(model).rows.map((r) => model.qualifiedName(r.id)));
    for (const [seed, m] of drawn) {
      const p = packageOf(seed);
      const named = (xs: readonly string[]): string => xs.map((x) => x.replace(`${p}::`, '')).join(', ') || 'nothing';
      const wrongs = new Map<string, Set<string>>();
      const wrong = (kind: string, detail: string, reader: string): void => { const key = `${kind}\n${detail}`; wrongs.set(key, (wrongs.get(key) ?? new Set()).add(reader)); };
      for (const { reader, relation, links } of said) {
        for (const [q, got] of links) if (seedOf(q) === seed && got.length > 0 && m.of[q.replace(`${p}::`, '')] === undefined) wrong('A REQUIREMENT THE TEXT HAS NOT', q, reader);
        for (const [path, truth] of Object.entries(m.of)) {
          const got = links.get(`${p}::${path}`) ?? [];
          const want = truth[relation];
          tally.definite(`${reader}, ${relation}: ${got.length > 0 ? 'a link' : 'none'}`);
          const right = (s: { by: string[] }): boolean => s.by.some((b) => got.includes(`${p}::${b}`));
          const missed = want.said.filter((s) => !right(s));
          const extra = got.filter((g) => !want.said.some((s) => s.by.some((b) => `${p}::${b}` === g)));
          for (const s of want.said) tally.bump(`${relation}, ${s.how}: ${right(s) ? 'answered' : 'lost'}`);
          if (missed.length > 0) wrong(`${relation.toUpperCase()}, AND NOT SAID TO BE`, `${path} has ${named(got)}; the text says ${missed.map((s) => `${s.by[0]} (${s.how})`).join(', ')}`, reader);
          if (extra.length > 0) wrong(`NOT ${relation.toUpperCase()}, AND SAID TO BE`, `${path} has ${named(extra)}, which the text does not say`, reader);
          if (want.said.length === 0 && want.follows && got.length === 0) tally.bump(`${relation}: follows from a link of another requirement, and is shown without one`);
        }
      }
      for (const path of Object.keys(m.of)) if (!listed.has(`${p}::${path}`)) wrong('A REQUIREMENT LEFT OUT', path, 'requirements');
      for (const [key, readers] of wrongs) { const [kind, detail] = key.split('\n') as [string, string]; tally.wrong(seed, kind, `${[...readers].join(' and ')}: ${detail}`, m.text); }
    }
  }
  return tally.result;
}
