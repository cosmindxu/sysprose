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

/** Do the numbers the design gives itself stand? Those a requirement states, its limits, always do. */
interface Stands { given: boolean }

const requirement = (r: Asked): Claim => ({ all: [...r.limits, { any: [not({ all: r.assumes }), { all: r.requires }] }] });
const placed = (p: Place, stands: Stands): Claim => ({ all: [...p.facts, ...(stands.given ? p.given : [])] });
/** What is asked of one thing: what it is, and the requirements on it. */
const asked = (p: Place, of: readonly Asked[], stands: Stands): Claim => ({ all: [placed(p, stands), ...of.map(requirement)] });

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
    const inSet = new Set<string>();
    for (const g of (await consistencyReport(model, { withValues })).groups) {
      if (g.subject === null) { ownSet(g, drawn, kind, tally); continue; }
      const type = g.subject.typeQualifiedName ?? '';
      const [seed, pkg] = [seedOf(type), type.split('::')[0]!];
      const d = drawn.get(seed)!;
      const place = d.places.find((p) => `${pkg}::${p.name}` === type);
      if (place === undefined) { tally.wrong(seed, 'A SET ABOUT WHAT IS NO TYPE', `the requirements on ${type}: ${g.outcome}`, d.text); continue; }
      // One that a part of a nearer type is said to satisfy is asked with what is asked of that type.
      const listed = new Set(g.requirements.map((q) => q.qualifiedName));
      const members = d.asked.filter((r) => place.kinds.includes(r.of) && (r.by === undefined || listed.has(`${pkg}::${r.name}`)));
      for (const r of members) if (r.by !== undefined) inSet.add(`${pkg}::${r.name}`);
      // A definition is one of itself, and a part is not: `part def G :> F` is no part that has values of its own.
      const parts = d.places.filter((p) => !p.kinds.includes(p.name));
      // One that a part is said to satisfy is asked of that part alone (SysML 7.21.4), and one that nobody is, of each.
      const of = (p: Place, some: readonly Asked[]): Asked[] => some.filter((r) => r.by === undefined || r.by === p.name);
      // What is asked of each is asked of every part there is, by its own values and by what is said of it alone.
      const things = [place, ...parts.filter((p) => members.some((r) => r.by === p.name || (r.by === undefined && p.kinds.includes(r.of))))];
      const all = (some: readonly Asked[], stands: Stands): Claim[] => things.map((p) => asked(p, of(p, some), stands));
      const stands: Stands = { given: withValues };
      const can = all(members, stands).every(mayHold);
      if (g.outcome === 'inconclusive') { tally.open(`${kind}: open, and they ${can ? 'can' : 'cannot'}`); continue; }
      tally.definite(`${kind}: ${g.outcome}`);
      const where = `the requirements on ${type}${withValues ? ' at the values' : ''} (${g.requirements.map((q) => q.qualifiedName.replace(`${pkg}::`, '')).join(', ')})`;
      if (g.outcome === 'consistent') {
        if (!can) { tally.wrong(seed, 'CONSISTENT, AND THEY CANNOT ALL HOLD', where, d.text); continue; }
        if (!things.every((p) => mayHold({ all: [asked(p, of(p, members), stands), ...g.witness.flatMap((w) => takes(pkg, p.name, w) ?? [])] }))) tally.wrong(seed, 'A WITNESS THAT DOES NOT MEET THE SET', `${where}: ${g.witness.map((w) => `${w.symbol} = ${w.value}`).join(', ')}`, d.text);
      } else {
        if (can) { tally.wrong(seed, 'INCONSISTENT, AND THEY CAN ALL HOLD', `${where}: ${core(g)}`, d.text); continue; }
        const some = named(members, g.core.flatMap((m) => (m.requirement === null ? [] : [m.requirement.qualifiedName, m.qualifiedName])));
        if (all(some, stands).every(mayHold)) tally.wrong(seed, 'A CONFLICT THAT IS NONE', `${where}: ${core(g)}`, d.text);
      }
    }
    for (const [seed, d] of drawn) for (const r of d.asked) if (r.by !== undefined && !inSet.has(`${packageOf(seed)}::${r.name}`)) tally.wrong(seed, 'A REQUIREMENT IN NO SET', `${r.name}, which ${r.by} is said to satisfy`, d.text);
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
    // with a special or a part, a requirement on that is one of `E` only there
    const alone = d.places.length === 1;
    for (const { of, path } of d.measures) for (const freeAll of [false, true]) for (const withRequirements of alone ? [false, true] : [false]) {
      const place = d.places.find((p) => p.name === of)!;
      const range = rangeOf(path, withRequirements ? asked(place, d.asked, { given: !freeAll }) : placed(place, { given: !freeAll }));
      const kind = `ends${freeAll ? ', released' : ''}${withRequirements ? ', with the requirements' : ''}`;
      const name = `${packageOf(seed)}::${of}::${path.replaceAll('.', '::')}`;
      const report = await boundsReport(model, { measure: name, sense: 'both', freeAll, withRequirements });
      for (const b of report.bounds) {
        const definite = ['optimum', 'supremum', 'infimum', 'unbounded'].includes(b.outcome);
        if (!definite) { tally.open(`${kind}: open`); continue; }
        tally.definite(`${kind}: ${b.outcome}`);
        const want = b.sense === 'max' ? range?.high : range?.low;
        const right = range !== undefined && (want === undefined ? b.outcome === 'unbounded' : b.value !== null && Math.abs(b.value - want.at) < 1e-9 && (b.outcome === 'optimum') === want.taken);
        if (!right) tally.wrong(seed, 'AN END THAT IS NONE', `${b.sense} of ${name}${freeAll ? ', every value released' : ''}${withRequirements ? ', with the requirements' : ''}: ${b.outcome} ${b.value ?? ''}, and it is ${range === undefined ? 'that no design is left' : shown(want)}`, d.text);
      }
    }
  }
}

/** What is proved or refuted of each clause, under the assumptions of the requirement it is in, that one by itself. */
async function compareRows(model: Model, drawn: ReadonlyMap<number, DrawnDesigns>, tally: Tally): Promise<void> {
  const rows = (await verifyModel(model, { engine: 'smt' })).results.filter((r) => r.requirement !== null);
  for (const [seed, d] of drawn) {
    const pkg = packageOf(seed);
    for (const r of d.asked.flatMap((one) => [one, ...one.within])) {
      // A definition is proved with its own limit, where the requirement gives another.
      const heads = [r.name, ...(r.name.includes('::') || r.limits.length > 0 ? [] : [`A${r.name.slice(1)}`, `B${r.name.slice(1)}`])].filter((n) => n !== r.wider).map((n) => `${pkg}::${n}`);
      const around = d.asked.find((x) => x.within.includes(r));
      const by = r.by ?? around?.by;
      const place = d.places.find((p) => p.name === (by ?? r.of))!;
      for (const { text, is } of r.written) {
        const its = rows.filter((row) => { const [owner, at] = row.requirement!.qualifiedName.split(' in '); return squash(row.expression) === squash(text) && (at === undefined ? heads.includes(owner!) : heads.includes(at) || (at === `${pkg}::${by}` && heads.includes(owner!))); });
        if (its.length === 0) { tally.open('a clause: no row'); continue; }
        for (const row of its) {
          // In the requirement around it, or in what satisfies that one, it is owed where that one's assumptions hold: they imply all that it has.
          const isInIt = row.requirement!.qualifiedName.includes(' in ');
          const broken = mayHold({ all: [...place.facts, ...place.given, ...r.limits, ...r.assumes, ...(isInIt ? (around?.assumes ?? []) : []), not(is)] });
          if (row.claim !== 'proved' && row.claim !== 'holds-at-default' && row.claim !== 'vacuous' && row.claim !== 'refuted') { tally.open(`a clause: open, and it is ${broken ? 'not ' : ''}met by every design`); continue; }
          tally.definite(`a clause: ${row.claim}`);
          if ((row.claim === 'refuted') !== broken) tally.wrong(seed, broken ? 'PROVED, AND A DESIGN BREAKS IT' : 'REFUTED, AND EVERY DESIGN MEETS IT', `${row.requirement!.qualifiedName} \`${row.expression}\`: ${row.claim}`, d.text);
        }
      }
    }
  }
}

/** What is said of a constraint of `E` in each thing that is one: by its row there, or, where it has none, by all the rows there are. */
async function compareGoals(model: Model, drawn: ReadonlyMap<number, DrawnDesigns>, tally: Tally): Promise<void> {
  if (![...drawn.values()].some((d) => d.goals.length > 0)) return;
  for (const engine of ['smt', 'literal'] as const) {
    const rows = (await verifyModel(model, { engine })).results.map((r) => ({ at: r.clause.qualifiedName, is: r.claim === 'refuted' ? 'broken' : ['proved', 'vacuous', 'holds-at-values', 'holds-at-default'].includes(r.claim) ? 'met' : undefined }));
    for (const [seed, d] of drawn) for (const g of d.goals) {
      const of = `${packageOf(seed)}::E::${g.name}`;
      const its = rows.filter((r) => r.at.split(' in ')[0] === of);
      const all = its.length > 0 && its.every((r) => r.is === 'met') ? 'met' : undefined;
      for (const p of d.places) {
        const row = its.find((r) => r.at === (p.name === 'E' ? of : `${of} in ${packageOf(seed)}::${p.name}`));
        const said = row === undefined ? all : row.is;
        const kind = `a constraint, ${engine}${row === undefined ? ', with no row' : ''}`;
        const broken = mayHold({ all: [...p.facts, ...p.given, not(g.is)] });
        if (said === undefined) { tally.open(`${kind}: open, and it is ${broken ? 'not ' : ''}met by every design`); continue; }
        tally.definite(`${kind}: ${said}`);
        if ((said === 'broken') !== broken) tally.wrong(seed, `${broken ? 'MET, AND A DESIGN BREAKS IT' : 'BROKEN, AND EVERY DESIGN MEETS IT'}${row === undefined ? ', WITH NO ROW' : ''}`, `${of} of ${p.name}, ${engine}`, d.text);
      }
    }
  }
}

export async function compareDesigns(seeds: Seeds, size = 8, drawing = drawDesigns): Promise<Compared> {
  const tally = new Tally('open designs');
  const draw = (seed: number): DrawnDesigns => {
    const drawn = drawing(seed);
    return { ...drawn, text: `private import NumericalFunctions::sum; private import ControlFunctions::forAll;\n${drawn.text}` };
  };
  for await (const { model, drawn } of loaded(seeds, size, draw, tally)) {
    for (const d of drawn.values()) for (const f of new Set(d.forms)) tally.bump(`drawn: ${f}`);
    await compareSets(model, drawn, tally);
    await compareEnds(model, drawn, tally);
    await compareRows(model, drawn, tally);
    await compareGoals(model, drawn, tally);
  }
  return tally.result;
}
