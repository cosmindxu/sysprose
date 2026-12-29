/**
 * Systems of components that promise something, drawn from a seed, and which failures break what the system owes, by a search
 * over every set of them.
 *
 * What is asked is what the tool says it answers: a basic event is a promise (a requirement a part of the system satisfies, SysML
 * 7.21.4) that is not kept, or a link declared to fail that carries nothing then. A set of them is a cut set where the system can
 * break what it owes with every other promise kept. So each assignment of values that breaks what is owed says one thing: the
 * promises it breaks, and the links that must have failed for it, are a cut set; the minimal ones of these are the answer.
 * A requirement whose assumption is false is satisfied (SysML 8.4.17), and one is satisfied only where each requirement in it is
 * (7.21.2: a subrequirement is a required constraint, of the same subject).
 *
 * Each promise is written directly, inherited from another requirement, by its type, in part both, or in a requirement it is made of; and is made of the part as
 * the system has it, by the type of the part (in it or of it), by a part that is another name of it (a value or a binding, SysML
 * 7.13.3; a subset of a part that is one, KerML 7.3.4.4), of the part a special system redefines, or of one usage alone. What is
 * owed is read from the component, over a binding, or at the end of a flow, on links or not.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';

/** Values by name: `y0` what component 0 gives, `u0` what it takes, `e` what the system takes, `k0` what arrives of `y0`. */
type World = Readonly<Record<string, number>>;
interface Clause { text: (of: (name: string) => string) => string; holds: (w: World) => boolean; reads: Record<string, number[]> }

const OPS: Record<string, (a: number, b: number) => boolean> = { '>=': (a, b) => a >= b, '>': (a, b) => a > b, '<=': (a, b) => a <= b, '<': (a, b) => a < b };
const atom = (name: string, op: string, k: number): Clause => ({ text: (of) => `${of(name)} ${op} ${k}.0`, holds: (w) => OPS[op]!(w[name]!, k), reads: { [name]: [k] } });
const merge = (...cs: Clause[]): Record<string, number[]> => {
  const out: Record<string, number[]> = {};
  for (const c of cs) for (const [n, ks] of Object.entries(c.reads)) out[n] = [...(out[n] ?? []), ...ks];
  return out;
};
const sum = (a: string, b: string, op: string, k: number): Clause => ({ text: (of) => `${of(a)} + ${of(b)} ${op} ${k}.0`, holds: (w) => OPS[op]!(w[a]! + w[b]!, k), reads: { [a]: [], [b]: [] } });
const both = (word: 'and' | 'or' | 'implies', a: Clause, b: Clause): Clause => ({
  text: (of) => `(${a.text(of)}) ${word} (${b.text(of)})`,
  holds: (w) => (word === 'and' ? a.holds(w) && b.holds(w) : word === 'or' ? a.holds(w) || b.holds(w) : !a.holds(w) || b.holds(w)),
  reads: merge(a, b),
});

export interface Promise_ { name: string; of: number; assume?: Clause; clauses: Clause[]; /** The systems it is a promise of; all of them where absent. */ only?: string[]; how: string }
interface Link { name: string; fails: boolean }
interface Asked { cutSets: string[][]; vacuous: boolean }
export interface FaultModel {
  text: string;
  /** How the promises are written and made, for the counts. */
  ways: string[];
  /** The largest set asked for: the one the carrier on what is owed names, or 2. */
  order: number;
  /** By the system asked about: the minimal cut sets, each the names of its events, sorted; `[[]]` where it is broken with nothing failed. */
  asked: Record<string, Asked>;
}

/** Every value that can matter: each bound, a little either side, and far beyond. A quarter is less than any sum of three needs. */
const values = (bounds: readonly number[]): number[] => [...new Set([-50, 50, ...bounds.flatMap((k) => [k - 0.25, k, k + 0.25])])];
const minimal = (sets: string[][]): string[][] => {
  const all = [...new Map(sets.map((s) => [s.join('|'), s])).values()].sort((a, b) => a.length - b.length);
  const out: string[][] = [];
  for (const s of all) if (!out.some((m) => m.every((x) => s.includes(x)))) out.push(s);
  return out;
};

export function drawFaults(seed: number): FaultModel {
  const d = new Draw(seed * 7919 + 13);
  const n = d.of([2, 2, 3, 3]);
  const comps = Array.from({ length: n }, (_, i) => i);
  /** How what component i gives reaches the system: read there, bound to an attribute, or by a flow into a sink. */
  const reach = comps.map(() => d.of(['read', 'bind', 'bind', 'flow'] as const));
  /** What component i takes is what i - 1 gives, or what the system takes, or nobody says. */
  const takes = comps.map((i) => (d.chance(0.35) ? (i > 0 && d.chance(0.6) ? `y${i - 1}` : 'e') : undefined));

  /* The links of the flows: one, two beside each other, or one that runs over another. */
  const links: Link[] = [];
  const paths = comps.map((i): Link[][] => {
    if (reach[i] !== 'flow') return [];
    const link = (name: string): Link => { const l = { name, fails: d.chance(0.7) }; links.push(l); return l; };
    const how = d.of(['none', 'one', 'beside', 'over'] as const);
    if (how === 'none') return [];
    const l = link(`l${i}`);
    return how === 'one' ? [[l]] : how === 'beside' ? [[l], [link(`m${i}`)]] : [[l, link(`m${i}`)]];
  });
  /** The sets of links that leave flow i uncarried when they fail; none where some way of it cannot fail. */
  const cuts = paths.map((ways): string[][] => (ways.length === 0 ? [] : ways.reduce<string[][]>((sets, way) => sets.flatMap((s) => way.filter((l) => l.fails).map((l) => [...s, l.name])), [[]])));
  /** The name of what the system sees of i. */
  const seen = (i: number): string => (reach[i] === 'flow' ? `k${i}` : `y${i}`);

  /* The systems: S0, a special one that may redefine a part, and a usage of that. */
  const special = d.chance(0.6);
  const redefines = special ? comps.filter(() => d.chance(0.35)) : [];
  const usage = d.chance(0.5);
  const top = special ? 'S' : 'S0';

  /* The promises: one a component, sometimes two or none. */
  const promises: Promise_[] = [];
  const reqs: string[] = [];
  const satisfy: string[] = [];
  const inType: string[][] = comps.map(() => []);
  const names: string[] = [];
  const dir = d.chance(0.8) ? '>=' : '<=';
  const op = (): string => (d.chance(0.8) ? dir : `${dir[0]}`);
  /** One promise of a model at most is written another way than directly, and one made of another name, so that a fault in one way hides nothing else. */
  const [odd, other] = [d.chance(0.2) ? d.upTo(n) : -1, d.chance(0.15) ? d.upTo(n) : -1];
  for (const i of comps) for (let j = d.chance(0.1) ? 0 : d.chance(0.25) ? 2 : 1; j > 0; j--) {
    const name = `P${i}${j}`;
    const own = atom(`y${i}`, op(), d.of([1, 2, 3, 4]));
    const assume = takes[i] !== undefined && d.chance(0.6) ? atom(`u${i}`, op(), d.of([1, 2, 3])) : undefined;
    const of = (v: string): string => `c.${v[0]}`;
    const body = (...cs: string[]): string => `{ subject c : C${i}; ${cs.join(' ')} }`;
    const [a, g] = [assume === undefined ? '' : `assume constraint { ${assume.text(of)} }`, `require constraint { ${own.text(of)} }`];
    const clauses = [own];
    const how = odd === i && j === 1 ? d.of(['by its type', 'inherited', 'inherited by a definition', 'inherited and more', 'in a requirement of it'] as const) : d.of(['directly', 'of a definition'] as const);
    if (how === 'directly') reqs.push(`requirement ${name} ${body(a, g)}`);
    else if (how === 'of a definition') reqs.push(`requirement def ${name} ${body(a, g)}`);
    else if (how === 'by its type') reqs.push(`requirement def D${name} ${body(a, g)} requirement ${name} : D${name};`);
    else if (how === 'inherited') reqs.push(`requirement g${name} ${body(a, g)} requirement ${name} :> g${name};`);
    else if (how === 'inherited by a definition') reqs.push(`requirement def D${name} ${body(a, g)} requirement def ${name} :> D${name};`);
    else if (how === 'in a requirement of it') reqs.push(`requirement def D${name} ${body(a, g)} requirement ${name} { subject c : C${i}; requirement part_ : D${name}; }`);
    else {
      const more = atom(`y${i}`, op(), d.of([1, 2, 3, 4]));
      clauses.push(more);
      reqs.push(`requirement def D${name} ${body(a, g)} requirement ${name} : D${name} { require constraint { ${more.text(of)} } }`);
    }
    const by = other === i && j === 1 ? d.of(['=', 'bind', ':>'] as const) : d.of(['part', 'part', 'type', 'in the type', ...(redefines.includes(i) ? ['redefined', 'redefined'] as const : []), ...(usage ? ['usage'] as const : [])] as const);
    let only: string[] | undefined;
    if (by === 'part') satisfy.push(`satisfy ${name} by ${d.chance(0.5) || redefines.includes(i) ? 'S0' : top}::c${i};`);
    else if (by === 'type') satisfy.push(`satisfy ${name} by C${i};`);
    else if (by === 'in the type') inType[i]!.push(`satisfy ${name};`);
    else if (by === 'redefined') { satisfy.push(`satisfy ${name} by S::c${i};`); only = ['S', 'w']; }
    else if (by === 'usage') { satisfy.push(`satisfy ${name} by w.c${i};`); only = ['w']; }
    else {
      const r = `r${i}${j}`;
      names.push(by === '=' ? `ref part ${r} : C${i} = c${i};` : by === 'bind' ? `ref part ${r} : C${i}; bind ${r} = c${i};` : `ref part ${r} :> c${i};`);
      satisfy.push(`satisfy ${name} by S0::${r};`);
    }
    promises.push({ name, of: i, ...(assume ? { assume } : {}), clauses, ...(only ? { only } : {}), how: `${how}, ${by}` });
  }

  /* What is owed: of one, of either of two, of both, of their sum, of one where another is so. */
  const owed = (): Clause => {
    const promised = comps.filter((i) => promises.some((p) => p.of === i && p.only === undefined));
    const some = (): number => (promised.length > 0 && d.chance(0.9) ? d.of(promised) : d.upTo(n));
    const [i, j] = [some(), some()];
    /** Mostly what is promised, or a little less. */
    const one = (of: number): Clause => {
      const bound = promises.filter((p) => p.of === of).flatMap((p) => p.clauses.flatMap((c) => c.reads[`y${of}`]!));
      return atom(seen(of), op(), bound.length > 0 && d.chance(0.8) ? (dir === '>=' ? Math.max(...bound) - d.of([0, 1, 1]) : Math.min(...bound) + d.of([0, 1, 1])) : d.of([1, 2, 3]));
    };
    const [a, b] = [one(i), one(j)];
    if (i === j) return a;
    const how = d.of(['one', 'or', 'or', 'or', 'and', 'sum', 'sum', 'implies'] as const);
    return how === 'one' ? a : how === 'sum' ? sum(seen(i), seen(j), op(), d.of([1, 2, 3, 4, 5])) : both(how, a, b);
  };
  const owes = [owed(), ...(d.chance(0.35) ? [owed()] : [])];
  const given = takes.includes('e') && d.chance(0.7) ? atom('e', op(), d.of([1, 2, 3])) : undefined;

  /* The text. */
  const place = (v: string): string => (v === 'e' ? 's.e' : v[0] === 'k' ? `s.k.i${v[1]}` : reach[Number(v[1])] === 'bind' ? `s.a${v[1]}` : `s.c${v[1]}.y`);
  /** How what is owed is written: in one place, or one clause of it in the definition, or in a requirement it is made of. */
  const typed = d.chance(0.8) ? 'directly' : d.of(['by a definition', 'by a definition and more', 'in a requirement of it'] as const);
  // The annotation of a definition is not one of its usages.
  const order = typed !== 'by a definition' && d.chance(0.5) ? d.of([1, 2, 3, 4]) : undefined;
  const clause = (c: Clause): string => `require constraint { ${c.text(place)} }`;
  const block = (clauses: Clause[], more = ''): string => `{ subject s : S0; ${given && clauses === owes ? `assume constraint { ${given.text(place)} }` : ''} ${clauses.map(clause).join(' ')} ${more} }`;
  const bound = order === undefined ? '' : `@SysproseVerification::FaultHypothesis { attribute maxOrder = ${order}; }`;
  const assumed = given ? `assume constraint { ${given.text(place)} }` : '';
  const need = typed === 'directly' ? `requirement Top ${block(owes, bound)}`
    : typed === 'by a definition' ? `requirement def TopD ${block(owes)} requirement Top : TopD;`
    : typed === 'by a definition and more' ? `requirement def TopD ${block(owes.slice(0, 1))} requirement Top : TopD { ${bound} ${assumed} ${owes.slice(1).map(clause).join(' ')} }`
    : `requirement def TopD ${block(owes.slice(0, 1))} requirement Top { subject s : S0; ${bound} ${assumed} ${owes.slice(1).map(clause).join(' ')} requirement part_ : TopD; }`;
  const system: string[] = [
    'attribute e : Real;',
    ...comps.map((i) => `part c${i} : C${i};`),
    ...(reach.includes('flow') ? ['part k : K;'] : []),
    ...comps.flatMap((i) => {
      const into = takes[i] === undefined ? [] : [`bind c${i}.u = ${takes[i] === 'e' ? 'e' : `c${i - 1}.y`};`];
      if (reach[i] === 'bind') return [...into, `attribute a${i} : Real; bind a${i} = c${i}.y;`];
      if (reach[i] !== 'flow') return into;
      const mine = paths[i]!;
      const over = mine.length === 1 && mine[0]!.length === 2;
      return [...into, `flow f${i} from c${i}.y to k.i${i};`,
        ...mine.flat().map((l) => `connection ${l.name} connect c${i} to k${l.fails ? ' { @SysproseVerification::LinkFailure { } }' : ';'}`),
        ...mine.map(([l]) => `allocate f${i} to ${l!.name};`), ...(over ? [`allocate ${mine[0]![0]!.name} to ${mine[0]![1]!.name};`] : [])];
    }),
    ...names,
  ];
  const asks = [...new Set([...(d.chance(0.5) ? ['S0'] : []), top, ...(usage ? ['w'] : [])])];
  const text = [
    ...comps.map((i) => `part def C${i} { attribute y : Real; attribute u : Real; ${inType[i]!.join(' ')} }`),
    ...(reach.includes('flow') ? [`part def K { ${comps.map((i) => `attribute i${i} : Real;`).join(' ')} }`] : []),
    `part def S0 { ${system.join(' ')} }`,
    ...(special ? [`part def S :> S0 { ${redefines.map((i) => `part :>> c${i};`).join(' ')} }`] : []),
    ...(usage ? [`part w : ${top};`] : []),
    ...reqs,
    need,
    ...satisfy,
    ...asks.map((x) => `satisfy Top by ${x};`),
  ].join('\n');

  /* The search. */
  const answer = (of: string): Asked => {
    const mine = promises.filter((p) => p.only === undefined || p.only.includes(of));
    const reads = merge(...mine.flatMap((p) => [...p.clauses, ...(p.assume ? [p.assume] : [])]), ...owes, ...(given ? [given] : []));
    // A value that another is equal to matters at the bounds of both.
    const bounds = (names_: string[]): number[] => names_.flatMap((x) => reads[x] ?? []);
    const takers = (v: string): string[] => comps.filter((i) => takes[i] === v).map((i) => `u${i}`);
    const free: [string, number[]][] = [
      ...comps.map((i): [string, number[]] => [`y${i}`, values(bounds([`y${i}`, `k${i}`, ...takers(`y${i}`)]))]),
      ...(takes.includes('e') ? [['e', values(bounds(['e', ...takers('e')]))] as [string, number[]]] : []),
      // What arrives where nothing brings it: anything, and `NaN` stands for what was sent.
      ...comps.filter((i) => cuts[i]!.length > 0).map((i): [string, number[]] => [`k${i}`, [NaN, ...values(bounds([`k${i}`]))]]),
    ];
    const sets: string[][] = [];
    let kept = false;
    const w: Record<string, number> = {};
    const look = (): void => {
      for (const i of comps) { w[`u${i}`] = takes[i] === undefined ? 0 : w[takes[i]!]!; if (cuts[i]!.length === 0) w[`k${i}`] = w[`y${i}`]!; }
      if (given && !given.holds(w)) return;
      const lost = comps.filter((i) => cuts[i]!.length > 0 && sent[i] !== true);
      const broken = mine.filter((p) => !(p.assume && !p.assume.holds(w)) && !p.clauses.every((c) => c.holds(w))).map((p) => p.name);
      if (broken.length === 0 && lost.length === 0) kept = true;
      if (owes.every((c) => c.holds(w))) return;
      let ways: string[][] = [broken];
      for (const i of lost) ways = ways.flatMap((s) => cuts[i]!.map((c) => [...s, ...c]));
      for (const s of ways) sets.push([...new Set(s)].sort());
      if (sets.length > 5000) sets.splice(0, sets.length, ...minimal(sets));
    };
    const sent: Record<number, boolean> = {};
    const walk = (at: number): void => {
      if (at === free.length) { look(); return; }
      const [name, vs] = free[at]!;
      for (const v of vs) {
        if (name[0] === 'k') { const i = Number(name[1]); sent[i] = Number.isNaN(v); w[name] = sent[i] ? w[`y${i}`]! : v; } else w[name] = v;
        walk(at + 1);
      }
    };
    walk(0);
    return { cutSets: minimal(sets), vacuous: !kept };
  };
  return { text, ways: [...promises.map((p) => p.how), ...(typed === 'directly' ? [] : [`owed ${typed}`])], order: order ?? 2, asked: Object.fromEntries(asks.map((x) => [x, answer(x)])) };
}
