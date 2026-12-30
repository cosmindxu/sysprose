/**
 * What every command says of a requirement at each part it is asked of, against ../independent/asked-models: the rows of `verify` with
 * both engines, the numeric check, `consistency` and `bounds`.
 *
 * A row that names no part is about each part it is asked of that has no row of its own. A requirement that fails at a part, and of
 * which no row there says so or leaves it open, is as wrong as a row that says what is not so.
 */
import { boundsReport, consistencyReport, verifyModel } from '../../../src/api/verification';
import { checkConstraintsNumeric } from '../../../src/semantics/index';
import { drawAsked, type AskedClause, type AskedModel, type Ends } from '../independent/asked-models';
import { saidBy } from './asked-thing-answers';
import { Tally, loaded, packageOf, seedOf, squash, type Compared, type Seeds } from './compared';

/** `P1::R in P1::w::a (satisfy r by w.a)`: who writes the clause, the part, and the requirement the `satisfy` names. */
const LABEL = /^P\d+::([\w:]+?)(?: in P\d+::([\w:]+))?(?: \(satisfy (\w+) by [^)]*\)(?:#\d+)?)?$/;
const WORDS: Record<string, AskedClause['is'] | 'open'> = { proved: 'holds', 'holds-at-values': 'holds', 'holds-at-default': 'holds', refuted: 'fails', vacuous: 'vacuous' };

/** Is `word` what `is` comes to? What may fail is refuted by the values that make it. */
const isRight = (word: string, is: AskedClause['is']): boolean => word === is || (word === 'fails' && is === 'may fail') || (word === 'holds' && is === 'vacuous');

interface Row { /** The sentence beside it. */ why?: string; writer: string; place?: string; requirement?: string; clause: string; word: string }

function judge(tally: Tally, how: string, seed: number, drawn: AskedModel, rows: readonly Row[]): void {
  const at = (a: AskedClause, r: Row): boolean => squash(a.clause) === squash(r.clause) && (r.requirement === undefined ? r.writer === a.writer || r.writer === a.requirement : r.requirement === a.requirement);
  const isNamed = (r: Row): boolean => r.place !== undefined;
  // A part of a definition stands for that part in each of its places.
  const isOf = (a: AskedClause, r: Row): boolean => a.place === r.place || (r.place!.startsWith('W::') && a.place.endsWith(r.place!.slice(1)));
  const own = (a: AskedClause): Row[] => rows.filter((r) => isNamed(r) && r.place === a.place && at(a, r));
  // Said of a part by two `satisfy`, one with a body: that one's row names the part, and the other's may be the one that names none.
  const isTwice = (a: AskedClause, r: Row): boolean => drawn.asked.filter((x) => x.place === a.place && at(x, r)).length > 1;
  for (const r of rows) {
    const about = drawn.asked.filter((a) => at(a, r) && (isNamed(r) ? isOf(a, r) : own(a).length === 0 || isTwice(a, r)));
    if (r.word === 'open') { tally.open(`${how}: open`); if (process.env.INDEPENDENT_SHOW) tally.bump(`${how}: open, ${(r.why ?? '').replace(/`[^`]*`/g, '…').slice(0, 170)}`); continue; }
    tally.definite(`${how}: ${r.word}`);
    const what = `${how} says ${r.word}: ${r.writer}${r.place === undefined ? '' : ` in ${r.place}`} | ${r.clause}`;
    if (about.length === 0) { if (r.word === 'fails') tally.wrong(seed, `${how}: WHAT NOBODY IS ASKED`, `${what}, asked of nobody so`, drawn.text); else tally.bump(`${how}: a row of nobody`); continue; }
    if (!about.some((a) => isRight(r.word, a.is))) tally.wrong(seed, `${how}: A ROW THAT IS NOT SO`, `${what}, and it is ${about.map((a) => `${a.is} (${a.requirement} at ${a.place})`).join(', ')}`, drawn.text);
  }
  for (const a of drawn.asked) {
    if (a.is !== 'fails' || a.isAny) continue;
    const named = own(a);
    const its = [...named, ...rows.filter((r) => !isNamed(r) && at(a, r) && (named.length === 0 || isTwice(a, r)))];
    // One line is said for all the places something is undecided in: it names the others.
    const isInALine = rows.some((r) => r.word === 'open' && at(a, r) && /undecided (?:too )?in \d+/.test(r.why ?? ''));
    if (!isInALine && !its.some((r) => r.word === 'fails' || r.word === 'open')) tally.wrong(seed, `${how}: WHAT FAILS IS NOT SAID`, `${how} says nothing of ${a.requirement} at ${a.place} | ${a.clause}, which fails`, drawn.text);
  }
}

const rowOf = (label: string, clause: string, word: string): Row => {
  const [, writer = '', place, requirement] = LABEL.exec(label) ?? [];
  // `R1 in q1` is the clause of R1 as q1 has it, of no part; the r of a W is its a.
  if (place !== undefined && /^q\d$/.test(place)) return { writer, clause, word, requirement: place };
  return { writer, clause, word, ...(place === undefined ? {} : { place: place.replace(/::r$/, '::a') }), ...(requirement === undefined ? {} : { requirement }) };
};

/** The ends of `ends` on the side `sense`, in words. */
const wordsOf = (ends: readonly Ends[], sense: 'min' | 'max'): string[] => ends.map((is) => {
  const end = is === 'none' ? undefined : sense === 'min' ? is.low : is.high;
  return is === 'none' ? 'none can be' : end === undefined ? 'no end' : `${end.at}${end.taken ? '' : ', not taken'}`;
});

export async function compareAsked(seeds: Seeds, size = 6): Promise<Compared> {
  const tally = new Tally('requirements asked');
  for await (const { model, drawn } of loaded(seeds, size, drawAsked, tally)) {
    const bySeed = <T>(all: readonly T[], of: (x: T) => string): Map<number, T[]> => { const out = new Map<number, T[]>(); for (const x of all) out.set(seedOf(of(x)), [...(out.get(seedOf(of(x))) ?? []), x]); return out; };
    for (const engine of ['smt', 'literal'] as const) {
      const said = bySeed((await verifyModel(model, { engine })).results.filter((r) => r.requirement != null), (r) => r.requirement!.qualifiedName);
      for (const [seed, d] of drawn) judge(tally, engine, seed, d, (said.get(seed) ?? []).map((r) => ({ ...rowOf(r.requirement!.qualifiedName, r.expression, WORDS[r.claim] ?? 'open'), why: r.detail })));
    }
    // It names no part, and knows no assumptions: only that it finds nothing false where nothing is, and something where something is.
    const numeric = checkConstraintsNumeric(model).filter((c) => /^P\d+::/.test(model.qualifiedName(String(c.id).split('@')[0]!)));
    const numericOf = bySeed(numeric, (c) => model.qualifiedName(String(c.id).split('@')[0]!));
    const violated = new Set(numeric.filter((c) => c.result === 'violated').map((c) => seedOf(model.qualifiedName(String(c.id).split('@')[0]!))));
    for (const [seed, d] of drawn) {
      const isFalse = d.asked.some((a) => a.is === 'fails' || a.is === 'may fail' || a.is === 'vacuous');
      if (violated.has(seed)) { tally.definite('numeric: violated'); if (!isFalse) tally.wrong(seed, 'numeric: VIOLATED WHERE NOTHING IS', 'the numeric check says that something is violated', d.text); }
      // Nor is a clause violated that holds of each part it is asked of: at the values of the type it is asked of nobody.
      for (const c of numericOf.get(seed) ?? []) {
        const its = d.asked.filter((a) => squash(a.clause) === squash(c.raw ?? ''));
        if (c.result === 'violated' && its.length > 0 && its.every((a) => a.is === 'holds')) tally.wrong(seed, 'numeric: VIOLATED WHERE IT HOLDS', `the numeric check says that ${c.raw} is violated, and it holds at ${its.map((a) => a.place).join(', ')}`, d.text);
      }
      for (const a of d.asked) {
        if (a.is !== 'fails' || a.isAny) continue;
        if (!(numericOf.get(seed) ?? []).some((c) => c.result !== 'satisfied' && squash(c.raw ?? '') === squash(a.clause))) tally.wrong(seed, 'numeric: WHAT FAILS IS NOT SAID', `the numeric check says nothing of ${a.requirement} at ${a.place} | ${a.clause}, which fails`, d.text);
      }
    }
    for (const withValues of [false, true]) {
      const how = withValues ? 'sets at the values' : 'sets';
      const sets = bySeed((await consistencyReport(model, { withValues })).groups.filter((g) => g.requirements.length > 0), (g) => g.requirements[0]!.qualifiedName);
      for (const [seed, groups] of sets) {
        const d = drawn.get(seed)!;
        const names = (g: (typeof groups)[number]): string[] => g.requirements.map((r) => r.qualifiedName.split('::').at(-1)!);
        // Of what is a D there is a set of its own, where something is asked of it: the set of a C may leave that to it.
        // And where no part is a D, that there can be none is nothing against the parts there are.
        const isOne = new Set(groups.map((g) => g.subject?.typeId)).size < 2;
        for (const g of groups) {
          if (g.outcome === 'inconclusive') { tally.open(`${how}: open`); continue; }
          tally.definite(`${how}: ${g.outcome}`);
          const special = /::([DW])$/.exec(g.subject?.typeQualifiedName ?? '')?.[1] as 'D' | 'W' | undefined;
          const can = special !== undefined ? [d.together(names(g), withValues, special)] : [d.together(names(g), withValues, 'there'), ...(isOne ? [] : [d.together(names(g), withValues, 'C')])];
          if (!can.includes(g.outcome === 'consistent')) tally.wrong(seed, `${how}: NOT SO`, `${how}: ${names(g).join(', ')} ${g.outcome}`, d.text);
        }
        if (groups.every((g) => g.outcome === 'consistent') && groups.some((g) => !d.together(names(g), withValues, 'there'))) tally.wrong(seed, `${how}: NOBODY SAYS SO`, `${how}: all consistent, and they are not`, d.text);
      }
    }
    for (const [seed, d] of drawn) {
      for (const e of d.ends) {
        for (const freeAll of [false, true]) {
          const how = freeAll ? 'ends, released' : 'ends';
          for (const b of (await boundsReport(model, { measure: `${packageOf(seed)}::${e.measure}`, sense: 'both', withRequirements: true, freeAll })).bounds) {
            const [said, right] = [saidBy(b), wordsOf(freeAll ? e.released : e.at, b.sense)];
            if (said === undefined) { tally.open(`${how}: open`); continue; }
            tally.definite(`${how}: ${/^-?\d/.test(said) ? 'an end' : said}`);
            if (!right.includes(said)) tally.wrong(seed, `${how}: NOT ONE`, `${b.sense} of ${e.measure}, ${how}: ${said}, and it is ${right.join(' or ')}`, d.text);
          }
        }
      }
    }
  }
  return tally.result;
}
