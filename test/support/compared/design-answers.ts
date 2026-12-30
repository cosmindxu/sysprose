/**
 * What the proof engines say of designs left open, against the search of ../independent/open-designs: proofs, refutations with
 * their witnesses, vacuity, facts called inconsistent, sets of requirements called inconsistent, and bounds of a measure.
 *
 * A design found by the search decides that a definite answer is wrong. None found leaves the answer standing: the search
 * looks at a grid of values, not at all of them.
 */
import { boundsReport, consistencyReport, verifyModel, type ObligationVerdict } from '../../../src/api/verification';
import { Draw } from '../independent/draw';
import { VARS, World, drawDesign, drawRedefined, showPoint, type DrawnDesign, type Reading } from '../independent/open-designs';
import { Contradiction, NoSuchName, parseNum, qname, text as textOf, toNumber, type Attr, type Inst, type Node, type Ty, type Val } from '../independent/requirement-reading';
import { Tally, loaded, packageOf, seedOf, squash, type Compared, type Seeds } from './compared';

type Drawn = DrawnDesign & { text: string; free?: string; group?: string };
/** Facts that cannot hold together leave every proof over the same text open, so such a model is loaded by itself. */
const draw = (seed: number): Drawn => {
  const drawn = drawDesign(seed);
  const d = new Draw(seed * 7919 + 1);
  return { ...drawn, text: drawn.members.map(textOf).join('\n'), free: drawn.freeable.length > 0 && d.chance(0.6) ? d.of(drawn.freeable) : undefined, group: drawn.contradictory ? 'alone' : undefined };
};

/** The designs of {@link drawRedefined}; a value released is released where it is redefined too. */
export const redefined = (seed: number): Drawn | undefined => {
  const drawn = drawRedefined(seed);
  return drawn && { ...drawn, text: drawn.members.map(textOf).join('\n'), free: drawn.freeable.length > 0 ? new Draw(seed * 7919 + 1).of(drawn.freeable) : undefined };
};
/** The names to release `name` by, of each type that states it a value. */
const releasing = (seed: number, d: Drawn, name: string): string[] =>
  d.members.flatMap((m) => (m.k === 'def' && m.members.some((a) => a.k === 'attr' && a.name === name && a.value !== undefined) ? [`${packageOf(seed)}::${m.name}::${name}`] : []));

/** The reference has no reading of what it does not read; those rows are counted and not compared. */
const readable = <T>(f: () => T): T | undefined => { try { return f(); } catch (e) { if (e instanceof NoSuchName || e instanceof Contradiction) return undefined; throw e; } };

type Witness = readonly { symbol: string; value: unknown; term?: unknown }[];
/** The values the witness gives n itself or, where it gives none, a type of n, the nearest first. */
function ownOf(world: World, n: Node, witness: Witness): Map<string, Val> {
  const line = [n, ...world.ref.generals(n).flatMap((g) => [g, ...world.ref.generals(g)])].map(qname);
  const point = new Map<string, Val>();
  for (const at of line) for (const [name, v] of witnessOf(witness.filter((x) => x.symbol.startsWith(`${at}::`) && !x.symbol.slice(at.length + 2).includes('::')))) if (!point.has(name)) point.set(name, v);
  return point;
}
/**
 * What `n` asserts and the witness breaks, with the values it gives n itself or, where it gives none, a type of n, the nearest
 * first. A fact of a feature the witness leaves out is not judged.
 */
function brokenBy(world: World, n: Node, witness: Witness): string | undefined {
  const point = ownOf(world, n, witness);
  world.ref.assign = point;
  const broken = world.factsOf(n).filter((a) => world.holds(a.e, a.lex, { node: n, static: true }) === false);
  return broken.length === 0 ? undefined : `${showPoint(point)} breaks ${broken.length} of what ${qname(n)} asserts`;
}

/** The values of the witness, by the last segment of each name. */
function witnessOf(witness: Witness): Map<string, Val> {
  const out = new Map<string, Val>();
  for (const x of witness) {
    const name = x.symbol.split('::').at(-1)!;
    const int = VARS.find(([n]) => n === name)?.[1] === 'Integer';
    if (typeof x.value === 'boolean') out.set(name, { k: 'bool', b: x.value });
    else if (typeof x.value === 'number') {
      let v: Val;
      try { v = { k: 'num', v: parseNum(String(x.term).replace(/^\(- (.*)\)$/, '-$1')), dim: '1', int }; }
      catch { v = { k: 'num', v: parseNum(x.value.toFixed(9).replace(/\.?0+$/, '') || '0'), dim: '1', int }; }
      out.set(name, v);
    }
  }
  return out;
}

/** What is wrong with one row of the solver, if anything. */
function faultOf(world: World, r: Reading, row: ObligationVerdict, drawn: Drawn, released: boolean, tally: Tally): [kind: string, detail: string] | undefined {
  if (row.claim === 'proved' || row.claim === 'holds-at-default') {
    if (r.axioms.length > 0 && r.open.length > 0 && drawn.contradictory && !world.find(r, () => true)) return ['PROVED FROM A CONTRADICTION', ''];
    const against = world.find(r, (p) => p.assumes === true && p.goal === false);
    return against && ['FALSE PROOF', `counterexample ${showPoint(against)}`];
  }
  if (row.claim === 'vacuous') {
    const meets = world.find(r, (p) => p.assumes === true);
    return meets && ['VACUOUS BUT A DESIGN MEETS THE ASSUMPTIONS', showPoint(meets)];
  }
  if (row.code === 'verification/inconsistent-axioms') {
    const meets = world.find(r, () => true);
    return meets && ['FACTS CALLED INCONSISTENT BUT A DESIGN MEETS THEM', showPoint(meets)];
  }
  if (row.claim !== 'refuted') return undefined;
  // Of `h : H` it gives h.z = 0 beside a z of any H: the clause is about h.
  const witness = new Map([...witnessOf(row.witness), ...ownOf(world, r.subject.node, row.witness)]);
  for (const x of row.witness) if (witness.get(x.symbol.split('::').at(-1)!)?.k === 'num' && VARS.find(([n]) => n === x.symbol.split('::').at(-1))?.[1] === 'Integer' && !Number.isInteger(x.value)) return ['A WITNESS THAT IS NO INTEGER', `${x.symbol} = ${x.value}`];
  if (r.open.every(([n]) => witness.has(n))) {
    // every open feature has a value in the witness, or none is open: there the clause is false and the rest holds
    world.ref.assign = witness;
    const facts = r.axioms.every((a) => world.holds(a.e, a.lex, r.subject) === true);
    const assumes = r.assumes.map((a) => world.holds(a, r.req, r.reqInst));
    const goal = world.holds(r.goal, r.req, r.reqInst);
    if (goal !== false || assumes.includes(false) || (r.open.length > 0 && (!facts || assumes.includes(undefined)))) {
      return ['A WITNESS THAT DOES NOT REFUTE', `at ${showPoint(witness) || 'the values'}: facts ${facts}, assumptions ${assumes.join(',') || 'none'}, clause ${goal}`];
    }
    if (r.open.length > 0 && !released && world.find(r, (p) => p.assumes === true && p.goal === true)) tally.bump('refuted by a witness, where another design meets it');
    return undefined;
  }
  // the witness leaves a feature open: then no design may meet the clause
  const meets = world.find(r, (p) => p.assumes === true && p.goal === true);
  return meets && ['REFUTED BUT A DESIGN MEETS IT', showPoint(meets)];
}

const isDefinite = (row: ObligationVerdict): boolean => ['proved', 'refuted', 'vacuous', 'holds-at-values', 'holds-at-default'].includes(row.claim) || row.code === 'verification/inconsistent-axioms';

export async function compareProofs(seeds: Seeds, drawing: (seed: number) => Drawn | undefined = draw): Promise<Compared> {
  const tally = new Tally('proofs');
  for await (const { model, drawn } of loaded(seeds, 10, drawing, tally)) {
    const free = [...drawn].flatMap(([seed, d]) => (d.free === undefined ? [] : releasing(seed, d, d.free)));
    for (const run of ['smt', ...(free.length > 0 ? ['released'] : []), 'literal'] as const) {
      const report = await verifyModel(model, run === 'literal' ? { engine: 'literal' } : { engine: 'smt', free: run === 'released' ? free : [] });
      const worlds = new Map<number, { world: World; readings: Reading[] } | undefined>();
      for (const row of report.results) {
        if (!row.requirement) continue;
        const [owner, place] = row.requirement.qualifiedName.split(' in ');
        const seed = seedOf(owner!);
        const d = drawn.get(seed)!;
        if (run === 'released' && d.free === undefined) continue; // as in the run before
        if (!worlds.has(seed)) worlds.set(seed, readable(() => { const world = new World(d.members, run === 'released' ? [d.free!] : [], packageOf(seed)); return { world, readings: world.readings() }; }));
        const known = worlds.get(seed);
        const r = known?.readings.find((x) => qname(x.req) === owner && x.goalText === squash(row.expression) && x.label === (place ?? null));
        if (!known || !r) { tally.bump(`${run}: a place the reference does not read`); continue; }
        if (!isDefinite(row)) { tally.open(`${run}: open`); continue; }
        const fault = readable(() => {
          if (run !== 'literal') return { fault: faultOf(known.world, r, row, d, run === 'released', tally) };
          // at the values: definite only where the clause has one answer whatever the open features are
          const against = row.claim === 'holds-at-values' || row.claim === 'holds-at-default' ? known.world.find(r, (p) => p.goal === false && p.assumes !== false)
            : row.claim === 'refuted' ? known.world.find(r, (p) => p.goal === true || p.assumes === false) : undefined;
          return { fault: against && ([row.claim === 'refuted' ? 'FALSE REFUTATION' : 'FALSE PROOF', `at ${showPoint(against)}`] as [string, string]) };
        });
        if (fault === undefined) { tally.bump('a bound value given another, which the reference does not read'); continue; }
        tally.definite(`${run}: ${row.claim === 'inconclusive' ? 'facts inconsistent' : row.claim}`);
        if (fault.fault) tally.wrong(seed, fault.fault[0], `${run === 'released' ? `smt --free ${d.free}` : run} ${row.requirement.qualifiedName}: ${squash(row.expression)} says ${row.claim}; ${fault.fault[1]}`, d.text);
      }
    }
    await compareConsistency(model, drawn, tally);
  }
  return tally.result;
}

/** A set of requirements called inconsistent: no design may keep the facts, the assumptions and the clauses of all of them. */
async function compareConsistency(model: Parameters<typeof consistencyReport>[0], drawn: Map<number, Drawn>, tally: Tally): Promise<void> {
  for (const withValues of [false, true]) {
    for (const g of (await consistencyReport(model, { withValues })).groups) {
      const names = g.requirements.map((q) => q.qualifiedName);
      const kind = `requirements together${withValues ? ', at the values' : ''}`;
      const seed = seedOf(names[0] ?? '');
      const d = drawn.get(seed);
      if (!d) continue;
      // What is asked of any one of the type, and of each part all that is asked of it: a requirement that nobody is said to satisfy, of each
      // of its type (KerML 7.3.2: what holds of a type, of all its instances), with the values released too.
      const asked = readable(() => {
        const world = new World(d.members, withValues ? [] : VARS.map(([n]) => n), packageOf(seed));
        const type = world.ref.all((x) => x.ast.k === 'def' && qname(x) === g.subject?.typeQualifiedName)[0];
        if (type === undefined) return undefined;
        const of = (node: Node): Reading[] => world.readings({ node, static: true }).filter((x) => names.includes(qname(x.req)));
        const any = of(type).filter((x) => x.label === null);
        const parts = world.partsOf(type).map(({ node }) => ({ name: qname(node), rows: of(node).filter((x) => x.label === null || x.label === qname(node)) }));
        const named = new Set(parts.flatMap(({ rows }) => rows.filter((x) => x.label !== null).map((x) => qname(x.req))));
        const ofEach = parts.map(({ name, rows }) => ({ name, rows: withValues || rows.some((x) => x.label !== null) ? rows : rows.filter((x) => !named.has(qname(x.req))) }));
        const sets = [{ name: 'the type', rows: any }, ...ofEach].filter(({ rows }) => rows.length > 0);
        return { world, type, sets };
      });
      const facts = (world: World, x: Reading): (boolean | undefined)[] => x.axioms.map((a) => world.holds(a.e, a.lex, x.subject));
      const assumed = (world: World, x: Reading): (boolean | undefined)[] => x.assumes.map((a) => world.holds(a, x.req, x.reqInst));
      const goal = (world: World, x: Reading): boolean | undefined => world.holds(x.goal, x.req, x.reqInst);
      const holds = (world: World, x: Reading): boolean => [...facts(world, x), ...assumed(world, x), goal(world, x)].every((v) => v === true);
      const breaks = (world: World, x: Reading): boolean => facts(world, x).includes(false) || (assumed(world, x).every((v) => v === true) && goal(world, x) === false);
      if (g.outcome !== 'inconsistent') {
        tally.open(`${kind}: ${g.outcome}`);
        if (g.outcome !== 'consistent' || !asked) continue;
        const { world, type, sets } = asked;
        const broken = readable(() => brokenBy(world, type, g.witness));
        if (broken !== undefined) tally.wrong(seed, 'CONSISTENT BY A DESIGN THE FACTS RULE OUT', `${names.join(', ')}: ${broken}`, d.text);
        world.ref.assign = new Map();
        const cannot = withValues ? readable(() => sets.find(({ rows }) => rows.every((x) => x.open.length === 0) && rows.some((x) => breaks(world, x)))?.name) : undefined;
        if (cannot !== undefined) tally.wrong(seed, 'CONSISTENT BUT ONE THAT IS ASKED BREAKS IT', `${names.join(', ')} at the values: ${cannot}`, d.text);
        continue;
      }
      if (!asked || new Set(asked.sets.flatMap(({ rows }) => rows.map((x) => qname(x.req)))).size !== names.length) { tally.bump(`${kind}: a set the reference does not read`); continue; }
      tally.definite(`${kind}: inconsistent`);
      const { world, sets } = asked;
      // One of them that cannot is reason enough.
      const met = readable(() => sets.map(({ name, rows }) => {
        for (const p of world.designs(rows[0]!.subject, rows[0]!.axioms, rows[0]!.open)) {
          world.ref.assign = p;
          if (rows.every((x) => holds(world, x))) return `${name}: ${showPoint(p) || 'as it is'}`;
        }
        return undefined;
      })) ?? [undefined];
      if (met.every((m) => m !== undefined)) tally.wrong(seed, 'INCONSISTENT BUT A DESIGN MEETS ALL', `${names.join(', ')}${withValues ? ' at the values' : ''}: ${met.join('; ')}`, d.text);
    }
  }
}

/** A bound of a measure: no design the facts admit lies outside it. */
export async function compareBounds(seeds: Seeds, drawing: (seed: number) => Drawn | undefined = draw): Promise<Compared> {
  const tally = new Tally('bounds');
  for await (const { model, drawn } of loaded(seeds, 10, (seed) => { const d = drawing(seed); return d?.contradictory === true ? undefined : d; }, tally)) {
    for (const [seed, d] of drawn) {
      const world = new World(d.members, [], packageOf(seed));
      const { ref } = world;
      // with every value released, where an end is attained the design it is attained at keeps the facts
      const freed = new World(d.members, VARS.map(([n]) => n), packageOf(seed));
      for (const n of freed.ref.all((x) => x.ast.k === 'part' && x.name === 'k')) {
        for (const [name, node] of freed.ref.members(n)) {
          if (node.ast.k !== 'attr' || node.ast.ty !== 'Real') continue;
          const measure = `${qname(n)}.${name}`;
          const report = await boundsReport(model, { measure, sense: 'both', freeAll: true }).catch((e: unknown) => { if (String(e).includes('names nothing')) return undefined; throw e; });
          for (const b of report?.bounds ?? []) {
            if (b.outcome !== 'optimum') {
              tally.open(`released, ${b.sense}: ${b.outcome}`);
              // nothing is without an end there where a fact of this feature alone fails far out
              const far = readable(() => brokenBy(freed, n, [{ symbol: `${qname(n)}::${name}`, value: b.sense === 'max' ? 1e6 : -1e6 }]));
              if (b.outcome === 'unbounded' && far !== undefined) tally.wrong(seed, 'UNBOUNDED BUT A FACT BOUNDS IT', `${measure} ${b.sense}: ${far}`, d.text);
              continue;
            }
            tally.definite(`released, ${b.sense}: ${b.outcome}`);
            const broken = readable(() => brokenBy(freed, n, b.witness));
            if (broken !== undefined) tally.wrong(seed, 'A BOUND AT A DESIGN THE FACTS RULE OUT', `${measure} ${b.sense} ${b.value}: ${broken}`, d.text);
          }
        }
      }
      for (const n of ref.all((x) => (x.ast.k === 'def' && x.name === 'H') || (x.ast.k === 'part' && (x.name === 'h' || x.name === 'k')))) {
        const subject: Inst = { node: n, static: true };
        const facts = world.factsOf(n);
        const open: [string, Ty][] = [];
        for (const [name, node] of ref.members(n)) if (node.ast.k === 'attr' && world.valueless(node)) open.push([name, (node.ast as Attr).ty]);
        const admitted: Map<string, Val>[] = [];
        if (!readable(() => admitted.push(...world.designs(subject, facts, open)))) continue;
        for (const [name, ty] of open) {
          if (ty !== 'Real') continue;
          const values = admitted.map((p) => p.get(name)!).map((v) => (v.k === 'num' ? toNumber(v.v) : NaN));
          const lo = Math.min(...values); const hi = Math.max(...values);
          const measure = `${qname(n)}${ref.members(n).get(name)!.owner === n ? '::' : '.'}${name}`; // `k.x`, of a part that has it from its type
          // a path that reaches only the reading of a feature in the part, which the text does not write, is refused by name
          const report = await boundsReport(model, { measure, sense: 'both' }).catch((e: unknown) => { if (measure.includes('.') && String(e).includes('names nothing')) return undefined; throw e; });
          if (report === undefined) { tally.bump('a part’s feature the tool has no name for'); continue; }
          if (n.name === 'k') tally.bump('of a part of the special', report.bounds.filter((b) => b.value !== null).length);
          for (const b of report.bounds) {
            if (b.value === null || !['optimum', 'supremum', 'infimum'].includes(b.outcome)) {
              // "unbounded" is an answer too, but a grid that ends cannot hold it to anything
              tally.open(`${b.sense}: ${b.outcome}`);
              continue;
            }
            tally.definite(`${b.sense}: ${b.outcome}`);
            const where = `${measure} ${b.sense} ${b.outcome} ${b.value}; designs from ${lo} to ${hi} keep the facts`;
            const beyond = b.sense === 'min' ? b.value - lo : hi - b.value;
            if (beyond > 1e-9 || (b.outcome !== 'optimum' && Math.abs(beyond) < 1e-9)) tally.wrong(seed, 'A BOUND THAT LEAVES A DESIGN OUT', where, d.text);
            // the grid goes from -2 to 6 by quarters: a bound inside it has a design within a step
            else if (b.value >= -1.75 && b.value <= 5.75 && beyond < -0.26) tally.bump('a bound with no design of the grid near it');
          }
        }
      }
    }
  }
  return tally.result;
}
