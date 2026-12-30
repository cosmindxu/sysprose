/**
 * What the readers say of the clauses of drawn requirement models, against ../independent/requirement-models: the check of
 * constraints, the numeric one, and both proof engines.
 *
 * The rows of the first two judge a clause by itself; those of the engines judge it under the assumptions of the requirement.
 */
import type { Model } from '../../../src/core';
import { ModelApi } from '../../../src/api/sdk';
import { verifyModel } from '../../../src/api/verification';
import { effectiveNameOf } from '../../../src/semantics/inheritance';
import { checkConstraintsNumeric } from '../../../src/semantics/solver';
import { bodyOf, contexts, contradictions, drawModel, type Ctx } from '../independent/requirement-models';
import { NoSuchName, type Member } from '../independent/requirement-reading';
import { Tally, loaded, packageOf, seedOf, squash, type Compared, type Seeds } from './compared';

type Reader = 'check' | 'numeric' | 'smt' | 'literal';
interface Said {
  reader: Reader;
  owner: string;
  expr: string;
  /** The place the clause is read in: `P1::h` for `P1::r in P1::h`, `~h` for an instance the check names, none for the requirement itself. */
  place: string | null;
  truth: 'T' | 'F' | 'V' | '-';
  raw: string;
}

const word = (raw: string): Said['truth'] =>
  (/^(satisfied|holds|proved|holds-at-values|holds-at-default)$/.test(raw) ? 'T' : /^(violated|refuted)$/.test(raw) ? 'F' : /^vacuous/.test(raw) ? 'V' : '-');

/** Every answer over the text, and the redefinitions the check says contradict a bound value, by qualified name. */
async function ask(model: Model): Promise<{ said: Said[]; contradicted: string[] }> {
  const said: Said[] = [];
  const contradicted = new Map<string, string>();
  // `attribute :>> x = 2.0;` has no name of its own
  const named = (id: string): string => { const e = model.get(id)!; return `${model.qualifiedName(e.ownerId!)}::${effectiveNameOf(model, e)}`; };
  for (const engine of ['smt', 'literal'] as const) {
    for (const r of (await verifyModel(model, { engine })).results) {
      if (!r.requirement) continue;
      const [owner, place] = r.requirement.qualifiedName.split(' in ');
      said.push({ reader: engine, owner: owner!, expr: squash(r.expression), place: place ?? null, truth: word(r.claim), raw: r.claim });
    }
  }
  const ownerOf = (clause: string): string | undefined => {
    const owner = model.get(model.get(clause.split('@')[0]!)?.ownerId ?? '');
    return owner && owner.eClass.includes('Requirement') ? model.qualifiedName(owner.id) : undefined;
  };
  const places = new Map<string, string>();
  for (const c of new ModelApi(model).checkConstraints()) {
    if (c.conflict !== undefined) { if (c.conflict === 'binding' && c.result === 'violated') contradicted.set(c.id, named(c.id)); continue; }
    const owner = ownerOf(c.id);
    if (owner === undefined) continue;
    said.push({ reader: 'check', owner, expr: squash(c.expression), place: null, truth: word(c.result), raw: c.result });
    for (const i of c.instances ?? []) {
      // `P::h (sub2)`: h, asked sub2.
      places.set(i.contextId, i.context.replace(/ \([^()]*\)$/, ''));
      said.push({ reader: 'check', owner, expr: squash(c.expression), place: `~${i.context}`, truth: word(i.result), raw: i.result });
    }
  }
  for (const c of checkConstraintsNumeric(model)) {
    if (contradicted.has(c.id)) continue; // the same row again
    const owner = ownerOf(c.id);
    if (owner === undefined) continue;
    // What it goes through on the way is named after the part it is read in.
    const at = c.id.split('@')[1]?.split('/')[0];
    said.push({ reader: 'numeric', owner, expr: squash(c.raw), place: at === undefined ? null : `~${places.get(at) ?? model.qualifiedName(at)}`, truth: word(c.result), raw: c.result });
  }
  return { said, contradicted: [...contradicted.values()] };
}

const last = (path: string): string => path.split(/::|\./).at(-1)!;

/** Holds the answers over one model to its readings. */
function judge(seed: number, text: string, readings: readonly Ctx[], said: readonly Said[], tally: Tally): void {
  const wrong = (kind: string, detail: string): void => tally.wrong(seed, kind, detail, text);
  for (const s of said) {
    if (s.truth === '-') { tally.open(`${s.reader}: open`); continue; }
    const where = `${s.reader} ${s.owner}${s.place ? ` in ${s.place}` : ''}: ${s.expr} says ${s.raw}`;
    // One row for all a requirement asks, where nothing of it is asked: it has no clause of its own, and is held to each.
    const ofAll = s.expr === '' && s.truth === 'V';
    const there = readings.filter((c) => c.owner === s.owner && (ofAll ? c.role === 'require' : c.expr === s.expr || c.here === s.expr)
      && (s.place === null ? c.generic : s.place.startsWith('~') ? c.keys.some((k) => last(k) === last(s.place!.slice(1))) : c.keys.includes(s.place)));
    // The engines answer for what is required; an assumption may be written with the same words.
    const required = there.filter((c) => c.role === 'require');
    const mine = (s.reader === 'smt' || s.reader === 'literal') && required.length > 0 ? required : there;
    if (mine.length === 0) { tally.definite(`${s.reader}: definite`); wrong('A READING THE TEXT HAS NOT', where); continue; }
    const byItself = s.reader === 'check' || s.reader === 'numeric';
    const truths = new Set(mine.map((c) => (byItself ? c.alone : c.truth)));
    if (s.reader === 'numeric' && !truths.has(s.truth) && mine.every((c) => c.open === 'no value')) {
      // The numeric check answers "at the solved values": of a feature with no value it takes the one an equality needs.
      // That is another question than what the text says, and is counted apart.
      tally.bump('numeric: answered at a value it solved for, not compared');
      continue;
    }
    tally.definite(`${s.reader}: definite`);
    if (truths.has(s.truth)) continue;
    // A proof says more than the text at its values: that it holds, or that the assumptions are met, for none or for every
    // value of a feature with none. It is held to the values tried.
    if (!byItself && s.truth !== 'F') {
      const seen = mine.flatMap((c) => [...(c.everywhere ?? ['-'])]);
      if (seen.length > 0 && !seen.includes('-') && !seen.includes('F') && (s.truth === 'T' || !seen.includes('T'))) { tally.bump(`${s.reader}: said of every value, and so of those tried`); continue; }
    }
    const kind = truths.has('X') ? 'DEFINITE ON A CONTRADICTION'
      : truths.has('-') ? 'DEFINITE WHERE THE TEXT GIVES NONE'
      : s.truth === 'V' ? 'VACUOUS BUT NOT'
      : truths.has('V') ? 'DEFINITE BUT VACUOUS'
      : s.truth === 'T' ? 'FALSE PROOF' : 'FALSE REFUTATION';
    wrong(kind, `${where}; the text gives ${[...truths].join('/')} ${mine.map((c) => c.why ?? '').join(' ')}`.trim());
  }
  // a place where the text makes a clause false, that no row of the proof names, while the rows there are all pass
  const proofs = said.filter((s) => s.reader === 'smt');
  for (const c of readings) {
    if (c.truth !== 'F' || c.role !== 'require' || c.generic || c.mayBeLeftOut === true) continue;
    const rows = proofs.filter((s) => s.owner === c.owner && (s.expr === c.expr || s.expr === c.here));
    if (rows.length > 0 && rows.every((s) => s.truth === 'T') && !rows.some((s) => s.place !== null && c.keys.includes(s.place))) {
      wrong('A FALSE READING LEFT OUT', `${c.owner} read in ${c.keys.join(' / ')}: ${c.expr} is false; rows: ${rows.map((s) => `${s.place ?? 'itself'} ${s.raw}`).join(', ')}`);
    }
  }
}

/**
 * A usage that subsets another and says something of its own. With one of those, or with two values for one feature, the tool
 * leaves every proof over the text open: such models are kept together, away from the rest.
 */
const narrowsAUsage = (m: Member): boolean =>
  (m.k === 'pkg' && m.members.some(narrowsAUsage))
  || (((m.k === 'part' && m.subsets !== undefined) || (m.k === 'req' && !m.isDef && m.specializes !== undefined)) && m.members.length > 0);

export async function compareValues(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('values');
  const draw = (seed: number): { readings: Ctx[]; against: Set<string>; group: string | undefined; text: string } | undefined => {
    const members = drawModel(seed);
    // now and then a `satisfy` names a requirement of the inner package from outside it: no such name there, so no model
    try {
      const against = contradictions(members, packageOf(seed));
      return { readings: contexts(members, packageOf(seed)), against, group: against.size > 0 || members.some(narrowsAUsage) ? 'no proofs' : undefined, text: bodyOf(members) };
    } catch (e) { if (e instanceof NoSuchName) return undefined; throw e; }
  };
  for await (const { model, drawn } of loaded(seeds, 12, draw, tally)) {
    const { said, contradicted } = await ask(model);
    for (const [seed, { readings, against, text }] of drawn) {
      judge(seed, text, readings, said.filter((s) => seedOf(s.owner) === seed), tally);
      for (const q of contradicted.filter((c) => seedOf(c) === seed)) {
        tally.definite('check: a value against a bound one');
        if (!against.has(q)) tally.wrong(seed, 'A CONTRADICTION THE TEXT HAS NOT', q, text);
      }
    }
  }
  return tally.result;
}
