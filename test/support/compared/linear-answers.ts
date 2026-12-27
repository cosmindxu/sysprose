/**
 * What the tool says of designs left open, against ../independent/linear-designs, which decides each question exactly: whether
 * the requirements on a part can all hold at once, between which ends a value lies, and what is proved or refuted.
 *
 * A witness and a named conflict are answers too: the witness has to be a design that meets the set, and the requirements named
 * have to be in conflict by themselves.
 */
import { boundsReport, consistencyReport, verifyModel, type ConsistencyReportGroup } from '../../../src/api/verification';
import type { Model } from '../../../src/core';
import { drawDesigns, type Asked, type DrawnDesigns, type Place } from '../independent/linear-designs';
import { mayHold, not, rangeOf, type Claim, type End, type Relation } from '../independent/linear';
import { Tally, loaded, packageOf, seedOf, squash, type Compared, type Seeds } from './compared';

/** Which numbers stand: those of the design and those the requirements state as limits. */
interface Stands { given: boolean; limits: boolean }

const requirement = (r: Asked, stands: Stands): Claim => ({ all: [...(stands.limits ? r.limits : []), { any: [not({ all: r.assumes }), { all: r.requires }] }] });
const placed = (p: Place, stands: Stands): Claim => ({ all: [...p.facts, ...(stands.given ? p.given : [])] });
/** What is asked of one thing: what it is, and the requirements on it. */
const asked = (p: Place, of: readonly Asked[], stands: Stands): Claim => ({ all: [placed(p, stands), ...of.map((r) => requirement(r, stands))] });

/** `r4` for whatever of the text belongs to it: `P1::Cap4 in P1::r4::q4`, `P1::A4`. */
const numberOf = (name: string): string | undefined => /^P\d+::[A-Za-z]+?(\d+)(::|$)/.exec(name)?.[1];
const named = (of: readonly Asked[], names: readonly string[]): Asked[] => of.filter((r) => names.some((n) => n.split(' in ').some((part) => numberOf(part) === r.name.slice(1))));

/** `P1::E::o::v = 3` as a relation of the unknown `o.v`. */
function takes(pkg: string, place: string, w: { symbol: string; value: unknown; term?: unknown }): Relation | undefined {
  const at = [`${pkg}::${place}::`, `${pkg}::r`].find((prefix) => w.symbol.startsWith(prefix));
  if (at === undefined || typeof w.value !== 'number') return undefined;
  const unknown = (at.endsWith('::r') ? w.symbol.slice(pkg.length + 2) : w.symbol.slice(at.length)).replaceAll('::', '.').replace(/\.q\d+\./, '.');
  const [, minus, n, , d] = /^\(?(- )?\(?(?:\/ )?(\d+)(\.0)?(?: (\d+)\.0)?\)*$/.exec(String(w.term)) ?? [];
  if (n === undefined) return undefined;
  return { left: { [unknown]: Number(d ?? 1) }, op: '==', right: { '': Number(n) * (minus ? -1 : 1) } };
}

/** Whether the requirements on a part can all hold. */
async function compareSets(model: Model, drawn: ReadonlyMap<number, DrawnDesigns>, tally: Tally): Promise<void> {
  for (const withValues of [false, true]) {
    const kind = `together${withValues ? ', at the values' : ''}`;
    for (const g of (await consistencyReport(model, { withValues })).groups) {
      if (g.subject === null) { ownSet(g, drawn, kind, tally); continue; }
      const type = g.subject.typeQualifiedName ?? '';
      const [seed, pkg] = [seedOf(type), type.split('::')[0]!];
      const d = drawn.get(seed)!;
      const place = d.places.find((p) => `${pkg}::${p.name}` === type)!;
      const members = d.asked.filter((r) => place.kinds.includes(r.of));
      const parts = d.places.filter((p) => !p.name.startsWith('E') && !p.name.startsWith('F'));
      // the set asks for the part that is said to satisfy some of them too
      const all = (of: readonly Asked[], stands: Stands): Claim[] => [asked(place, of, stands), ...parts.map((p) => asked(p, of.filter((r) => r.by === p.name), stands))];
      const answers = [true, false].map((limits) => all(members, { given: withValues, limits: withValues || limits }).every(mayHold));
      if (g.outcome === 'inconclusive') { tally.open(`${kind}: open, and they ${answers[0] ? 'can' : 'cannot'}`); continue; }
      if (answers[0] !== answers[1]) { tally.bump(`${kind}: only if a limit is another`); continue; }
      tally.definite(`${kind}: ${g.outcome}`);
      const where = `the requirements on ${type}${withValues ? ' at the values' : ''} (${g.requirements.map((q) => q.qualifiedName.replace(`${pkg}::`, '')).join(', ')})`;
      const stands: Stands = { given: withValues, limits: withValues };
      if (g.outcome === 'consistent') {
        if (!answers[0]) { tally.wrong(seed, 'CONSISTENT, AND THEY CANNOT ALL HOLD', where, d.text); continue; }
        const point = g.witness.flatMap((w) => takes(pkg, place.name, w) ?? []);
        if (!mayHold({ all: [asked(place, members, stands), ...point] })) tally.wrong(seed, 'A WITNESS THAT DOES NOT MEET THE SET', `${where}: ${g.witness.map((w) => `${w.symbol} = ${w.value}`).join(', ')}`, d.text);
      } else {
        if (answers[0]) { tally.wrong(seed, 'INCONSISTENT, AND THEY CAN ALL HOLD', `${where}: ${core(g)}`, d.text); continue; }
        const some = named(members, g.core.flatMap((m) => (m.requirement === null ? [] : [m.requirement.qualifiedName, m.qualifiedName])));
        if (all(some, stands).every(mayHold)) tally.wrong(seed, 'A CONFLICT THAT IS NONE', `${where}: ${core(g)}`, d.text);
      }
    }
  }
}
const core = (g: ConsistencyReportGroup): string => g.core.map((m) => `${m.qualifiedName} \`${m.expression}\``).join(', ');

/** The requirements that name no subject: each definition of them can be met, so together they can. */
function ownSet(g: ConsistencyReportGroup, drawn: ReadonlyMap<number, DrawnDesigns>, kind: string, tally: Tally): void {
  if (g.outcome === 'inconclusive') { tally.open(`${kind}, of no subject: open`); return; }
  tally.definite(`${kind}, of no subject: ${g.outcome}`);
  if (g.outcome === 'consistent') return;
  const seed = seedOf(g.core.find((m) => m.requirement !== null)?.requirement?.qualifiedName ?? '');
  tally.wrong(seed, 'INCONSISTENT, AND THEY CAN ALL HOLD', `the requirements with no subject: ${core(g)}`, drawn.get(seed)?.text ?? '');
}

const shown = (e: End | undefined): string => (e === undefined ? 'no end' : `${e.at}${e.taken ? '' : ', not taken'}`);
/** Between which ends each feature lies, the numbers as they stand and released, by the facts alone and with the requirements. */
async function compareEnds(model: Model, drawn: ReadonlyMap<number, DrawnDesigns>, tally: Tally): Promise<void> {
  for (const [seed, d] of drawn) {
    const place = d.places[0]!;
    // with a special or a part, a requirement on that is one of `E` only there
    const alone = d.places.length === 1;
    for (const measure of d.measures) for (const freeAll of [false, true]) for (const withRequirements of alone ? [false, true] : [false]) {
      const answers = [true, false].map((limits) => rangeOf(measure, withRequirements ? asked(place, d.asked, { given: !freeAll, limits: !freeAll || limits }) : placed(place, { given: !freeAll, limits: true })));
      const kind = `ends${freeAll ? ', released' : ''}${withRequirements ? ', with the requirements' : ''}`;
      const name = `${packageOf(seed)}::E::${measure}`;
      const report = await boundsReport(model, { measure: name, sense: 'both', freeAll, withRequirements });
      for (const b of report.bounds) {
        const wants = answers.map((a) => (b.sense === 'max' ? a?.high : a?.low));
        const definite = ['optimum', 'supremum', 'infimum', 'unbounded'].includes(b.outcome);
        if (!definite) { tally.open(`${kind}: open`); continue; }
        if (JSON.stringify(answers[0]) !== JSON.stringify(answers[1])) { tally.bump(`${kind}: only if a limit is another`); continue; }
        tally.definite(`${kind}: ${b.outcome}`);
        const want = wants[0];
        const right = answers[0] !== undefined && (want === undefined ? b.outcome === 'unbounded' : b.value !== null && Math.abs(b.value - want.at) < 1e-9 && (b.outcome === 'optimum') === want.taken);
        if (!right) tally.wrong(seed, 'AN END THAT IS NONE', `${b.sense} of ${name}${freeAll ? ', every value released' : ''}${withRequirements ? ', with the requirements' : ''}: ${b.outcome} ${b.value ?? ''}, and it is ${answers[0] === undefined ? 'that no design is left' : shown(want)}`, d.text);
      }
    }
  }
}

/** What is proved or refuted of each clause, under the assumptions of the requirement it is in, that one by itself. */
async function compareRows(model: Model, drawn: ReadonlyMap<number, DrawnDesigns>, tally: Tally): Promise<void> {
  const rows = (await verifyModel(model, { engine: 'smt' })).results.filter((r) => r.requirement !== undefined);
  for (const [seed, d] of drawn) {
    const pkg = packageOf(seed);
    for (const r of d.asked.flatMap((one) => [one, ...one.within])) {
      const heads = [r.name, ...(r.name.includes('::') ? [] : [`A${r.name.slice(1)}`, `B${r.name.slice(1)}`])].map((n) => `${pkg}::${n}`);
      const place = d.places.find((p) => p.name === r.of)!;
      for (const { text, is } of r.written) {
        const its = rows.filter((row) => { const [owner, at] = row.requirement!.qualifiedName.split(' in '); return squash(row.expression) === squash(text) && (at === undefined ? heads.includes(owner!) : heads.includes(at)); });
        if (its.length === 0) { tally.open('a clause: no row'); continue; }
        const broken = mayHold({ all: [...place.facts, ...place.given, ...r.limits, ...r.assumes, not(is)] });
        for (const row of its) {
          if (row.claim !== 'proved' && row.claim !== 'vacuous' && row.claim !== 'refuted') { tally.open(`a clause: open, and it is ${broken ? 'not ' : ''}met by every design`); continue; }
          tally.definite(`a clause: ${row.claim}`);
          if ((row.claim === 'refuted') !== broken) tally.wrong(seed, broken ? 'PROVED, AND A DESIGN BREAKS IT' : 'REFUTED, AND EVERY DESIGN MEETS IT', `${row.requirement!.qualifiedName} \`${row.expression}\`: ${row.claim}`, d.text);
        }
      }
    }
  }
}

export async function compareDesigns(seeds: Seeds, size = 8): Promise<Compared> {
  const tally = new Tally('open designs');
  const draw = (seed: number): DrawnDesigns => {
    const drawn = drawDesigns(seed);
    return { ...drawn, text: `private import NumericalFunctions::sum; private import ControlFunctions::forAll;\n${drawn.text}` };
  };
  for await (const { model, drawn } of loaded(seeds, size, draw, tally)) {
    for (const d of drawn.values()) for (const f of new Set(d.forms)) tally.bump(`drawn: ${f}`);
    await compareSets(model, drawn, tally);
    await compareEnds(model, drawn, tally);
    await compareRows(model, drawn, tally);
  }
  return tally.result;
}
