/**
 * Systems with promises at more than one level, and of several parts at once, drawn from a seed; with what may be said of each by a
 * search over every system of the kind.
 *
 * What the text says:
 *  - a promise (a requirement a part satisfies, SysML 7.21.4) made of a part of a type is one of that part in every system that has the
 *    type; one of `part cs : C[2]` is one of each value, and so of `part d1 : C[1] :> cs`, whose value is one of these (KerML 7.3.4.4);
 *    a variation is one of its variants (SysML 7.6.7), and a promise of it is one of whichever that is;
 *  - a subset that states no number inherits that of what it subsets (SysML 7.6.3), and is then all of it: whatever is said of a system
 *    with such a part is held to both readings, as one of them and as all;
 *  - a part with `[0..1]` may not be there, and nothing that names it says anything then;
 *  - what C says of two of its features is so of each part of it: they are one value there, whatever is promised.
 *
 * What is asked is what the tool says it answers. Of what a system owes: whether a system can be built at all in which every other
 * part, at any depth, keeps what is promised of it, with all the wiring; and if so, whether the nearest promises below it, with the
 * wiring in it, leave no system that breaks what it owes, and none in which one of them assumes what is not so while the others keep
 * theirs. Which of these promises, broken together, let it break is read off every system that does ({@link Truth.cutSets}); a value
 * of `cs` that has a name the text speaks of counts by that name.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';

const OPS: Record<string, (a: number, b: number) => boolean> = { '>=': (a, b) => a >= b, '>': (a, b) => a > b, '<=': (a, b) => a <= b, '<': (a, b) => a < b };

/** What a requirement says of the values at the places it names, from its subject: of each choice of one value a place. */
interface Clause { at: string[]; /** The bounds of the values at a place. */ bounds: [string, number][]; text: (of: (place: string) => string) => string; holds: (values: readonly number[]) => boolean }
const atom = (at: string, op: string, k: number): Clause => ({ at: [at], bounds: [[at, k]], text: (of) => `${of(at)} ${op} ${k}.0`, holds: ([v]) => OPS[op]!(v!, k) });
const sum = (a: string, b: string, op: string, k: number): Clause => ({ at: [a, b], bounds: [], text: (of) => `${of(a)} + ${of(b)} ${op} ${k}.0`, holds: ([v, w]) => OPS[op]!(v! + w!, k) });
const both = (word: 'and' | 'or', a: Clause, b: Clause): Clause => ({
  at: [...a.at, ...b.at],
  bounds: [...a.bounds, ...b.bounds],
  text: (of) => `(${a.text(of)}) ${word} (${b.text(of)})`,
  holds: (vs) => (word === 'and' ? a.holds(vs.slice(0, a.at.length)) && b.holds(vs.slice(a.at.length)) : a.holds(vs.slice(0, a.at.length)) || b.holds(vs.slice(a.at.length))),
});

interface Contract { name: string; of: 'C' | 'M' | 'S'; assume?: Clause; need: Clause }
/** Made of the part at `path` of each `holder`: of each of the type itself where it is empty. */
interface Made { contract: Contract; holder: string; path: string }

/** A part of a system: one value, the two of `[2]`, one of these, or the variants of one. */
type Is = { var: string } | { several: [string, string] } | { oneOf: string; states: boolean } | { variantOf: string };
interface Part { path: string; type: 'C' | 'M'; is?: Is; /** The parts it is there with, itself too, that may not be. */ if: string[] }
interface Equal { text: string; at: string; of: [string, string]; how: string }

export interface Truth {
  /** Can a system be built with every promise but what it owes and what it is in owes? */
  can: boolean;
  /** Do the nearest promises leave none that breaks it? */
  holds: boolean;
  /** Is what each of the nearest assumes so wherever the others keep their promises? */
  met: boolean;
  /** Does what it owes speak of a part that may not be there? */
  lacking: boolean;
  /** Each the names `contract on place`, sorted. */
  cutSets: string[][];
  /** The same failures, with every value that has a name of its own under it, whether the question speaks of that part or not. */
  named: string[][];
}
export interface DeepModel {
  text: string;
  ways: string[];
  /** Of the contract and the part (`S::m`), in each reading there is; `undefined` where the text has no such promise. */
  ask: (contract: string, part: string) => Truth[] | undefined;
  /** Is there a part that may not be there, or a variant? */
  loose: boolean;
  /** Does C only assert that its two names have one value? What that alone gives is no promise, and is rightly left open. */
  asserted: boolean;
}

const minimal = (sets: string[][]): string[][] => {
  const all = [...new Map(sets.map((s) => [s.join('|'), s])).values()].sort((a, b) => a.length - b.length);
  const out: string[][] = [];
  for (const s of all) if (!out.some((m) => m.every((x) => s.includes(x)))) out.push(s);
  return out;
};
const join = (...steps: string[]): string => steps.filter((s) => s !== '').join('.');
const within = (path: string, base: string): boolean => base === '' || path === base || path.startsWith(`${base}.`);
const below = (path: string, base: string): boolean => path !== base && within(path, base);

export function drawDeep(seed: number): DeepModel {
  const d = new Draw(seed * 6151 + 29);
  const ways: string[] = [];
  let left = 5;
  const take = (n: number, p: number): boolean => { if (left < n || !d.chance(p)) return false; left -= n; return true; };

  /* The parts of M, and of S. */
  left -= 2; // c and m.k
  const twoM = take(1, 0.25);
  const j = take(twoM ? 2 : 1, 0.3);
  const ks = !twoM && take(2, 0.3);
  const cs = take(2, ks ? 0.2 : 0.45);
  const v = take(1, 0.25);
  const states = (): boolean => d.chance(0.75);
  /** The names of some of several, and whether each states that it is one. */
  const named = (of: string, names: string[]): Part[] => names.slice(0, d.of([1, 1, 2])).map((n) => ({ path: n, type: 'C', is: { oneOf: of, states: states() }, if: [] }));
  const maybe = d.chance(0.12) ? d.of(['m', 'k'] as const) : undefined;
  const ofM: Part[] = [
    { path: 'k', type: 'C', is: { var: 'k' }, if: maybe === 'k' ? ['k'] : [] },
    ...(j ? [{ path: 'j', type: 'C' as const, is: { var: 'j' }, if: [] }] : []),
    ...(ks ? [{ path: 'ks', type: 'C' as const, is: { several: ['ks0', 'ks1'] as [string, string] }, if: [] }, ...named('ks', ['e1', 'e2'])] : []),
  ];
  /** A part of an M as one of what holds the M. */
  const inside = (m: string, p: Part): Part => ({
    path: join(m, p.path), type: p.type, if: [...(maybe === 'm' && m === 'm' ? ['m'] : []), ...p.if.map((x) => join(m, x))],
    ...(p.is === undefined ? {} : { is: 'var' in p.is ? { var: join(m, p.is.var) } : 'several' in p.is ? { several: p.is.several.map((x) => join(m, x)) as [string, string] } : 'oneOf' in p.is ? { ...p.is, oneOf: join(m, p.is.oneOf) } : p.is }),
  });
  const ofS: Part[] = [
    { path: 'c', type: 'C', is: { var: 'c' }, if: [] },
    ...['m', ...(twoM ? ['n'] : [])].flatMap((m) => [{ path: m, type: 'M' as const, if: maybe === 'm' && m === 'm' ? ['m'] : [] }, ...ofM.map((p) => inside(m, p))]),
    ...(cs ? [{ path: 'cs', type: 'C' as const, is: { several: ['cs0', 'cs1'] as [string, string] }, if: [] }, ...named('cs', ['d1', 'd2'])] : []),
    ...(v ? [{ path: 'v', type: 'C' as const, is: { var: 'v' }, if: [] }, ...['v1', 'v2'].map((x): Part => ({ path: `v.${x}`, type: 'C', is: { variantOf: 'v' }, if: [] }))] : []),
  ];
  const leaves = (parts: readonly Part[]): string[] => parts.filter((p) => p.type === 'C').map((p) => p.path);
  const isNamed = (parts: readonly Part[], path: string): boolean => { const { is } = parts.find((p) => p.path === path)!; return is !== undefined && ('oneOf' in is || 'several' in is); };

  /* What is joined: in S, in M, in a special S. */
  const equal = (parts: readonly Part[], at: string): Equal[] => {
    const of = leaves(parts).filter((p) => !/^(?:cs|ks|.*\.ks)$/.test(p) && !p.startsWith('v'));
    const [a, b] = [d.of(of), d.of(of)];
    if (a === b) return [];
    // A binding of one of several leaves both unread; an assert does not.
    const how = isNamed(parts, a) || isNamed(parts, b) ? 'assert' : d.of(['bind', 'bind', 'assert'] as const);
    return [{ at, of: [a, b], how, text: how === 'bind' ? `bind ${a}.y = ${b}.y;` : `assert constraint { ${a}.y == ${b}.y }` }];
  };
  const inM = d.chance(0.25) ? equal(ofM, 'M') : [];
  const inS = [...(d.chance(0.8) ? equal(ofS, 'S') : []), ...(d.chance(0.25) ? equal(ofS, 'S') : [])];
  const special = d.chance(0.3);
  const inH = special ? equal(ofS, 'H') : [];
  const usage = d.chance(0.25);

  /* The promises. */
  const dir = d.chance(0.8) ? '>=' : '<=';
  const other = dir === '>=' ? '<=' : '>=';
  const op = (against = 0.08): string => { const o = d.chance(against) ? other : dir; return d.chance(0.85) ? o : o[0]!; };
  const k = (): number => d.of([1, 2, 2, 3]);
  const made: Made[] = [];
  const contracts: Contract[] = [];
  const satisfy: string[] = [];
  const written = (holder: string, path: string): string => (path === '' ? holder : holder === 'w' ? `w.${path}` : `${holder}::${path}`);
  const promise = (contract: Contract, holder: string, path: string): void => {
    if (!contracts.includes(contract)) contracts.push(contract);
    made.push({ contract, holder, path });
    satisfy.push(`satisfy ${contract.name} by ${written(holder, path)};`);
    ways.push(`${contract.name} by ${written(holder, path)}`);
  };
  let n = 0;
  const ofC = (against?: number): Contract => ({ name: `p${(n += 1)}`, of: 'C', ...(d.chance(0.12) ? { assume: atom('', op(), k()) } : {}), need: atom('', op(against), k()) });
  // A variant and a part of M are named in what holds them.
  const placeOf = (path: string): [string, string] => {
    if (d.chance(0.05)) return ['C', ''];
    const [first, ...rest] = path.split('.');
    if (first === 'v' && rest.length > 0) return ['S', `v::${rest[0]}`];
    if ((first === 'm' || first === 'n') && rest.length > 0 && d.chance(0.75)) return ['M', rest.join('.')];
    return [usage && d.chance(0.2) ? 'w' : 'S', path];
  };
  for (const path of leaves(ofS)) {
    if (path.startsWith('n.')) continue;
    const { is } = ofS.find((p) => p.path === path)!;
    // Seldom of a part and of the several it is one of both: enough to meet, not so often that most contradict each other.
    const p = is !== undefined && 'oneOf' in is ? 0.35 : is !== undefined && 'variantOf' in is ? 0.3 : 0.9;
    for (let times = d.chance(p) ? (d.chance(0.12) ? 2 : 1) : 0; times > 0; times -= 1) {
      const [holder, at] = placeOf(path);
      promise(ofC(path.includes('.') ? 0.2 : undefined), holder, at);
    }
  }
  /** What is owed of some of `places`: mostly what is promised of one, or a little less. */
  const owed = (places: string[], ofPart: (path: string) => string): Clause => {
    const one = (path: string): Clause => {
      const by = made.filter((m) => ofPart(path) === `${m.holder === 'M' ? 'm.' : ''}${m.path.replace('::', '.')}`).map((m) => Number(/(\d+)\.0$/.exec(m.contract.need.text(() => ''))![1]));
      const b = by.length > 0 && d.chance(0.85) ? (dir === '>=' ? Math.max(...by) - d.of([0, 0, 1]) : Math.min(...by) + d.of([0, 0, 1])) : k();
      return atom(path, dir, Math.max(b, 0));
    };
    const [a, b] = [d.of(places), d.of(places)];
    if (a === b || d.chance(0.4)) return one(a);
    const how = d.of(['and', 'or', 'sum'] as const);
    return how === 'sum' ? sum(a, b, dir, d.of([2, 3, 4, 5])) : both(how, one(a), one(b));
  };
  const middle = d.chance(0.7);
  if (middle) {
    const mr: Contract = { name: 'mr', of: 'M', need: owed(leaves(ofM), (p) => `m.${p}`) };
    if (d.chance(0.6)) promise(mr, 'S', 'm'); else promise(mr, 'M', '');
  }
  const top: Contract = { name: 'Top', of: 'S', ...(d.chance(0.12) ? { assume: atom('c', op(), k()) } : {}), need: owed(leaves(ofS), (p) => p) };
  promise(top, 'S', '');
  if (special) promise(top, 'H', '');
  if (usage) promise(top, 'w', '');

  /* The text. */
  const number = (p: Part): string => (p.if.includes(p.path) ? ' [0..1]' : '');
  const body = (parts: readonly Part[], of: string): string => parts.filter((p) => !p.path.includes('.')).map((p) => {
    if (p.is !== undefined && 'several' in p.is) return `part ${p.path} : C[2];`;
    if (p.is !== undefined && 'oneOf' in p.is) return `part ${p.path} : C${p.is.states ? '[1]' : ''} :> ${p.is.oneOf};`;
    if (p.path === 'v') return 'variation part v : C { variant part v1 : C; variant part v2 : C; }';
    const own = inBody.get(`${of} ${p.path}`);
    return `part ${p.path} : ${p.type}${number(p)}${own === undefined ? ';' : ` { ${own} }`}`;
  }).join(' ');
  const clause = (word: string, c: Clause, of: Contract): string => `${word} constraint { ${c.text((p) => (p === '' ? `x.${calledIn(of, p)}` : `x.${p}.${calledIn(of, p)}`))} }`;
  // C may have a second name for its value, by what it says of itself: x and y are one in every system, whichever a text speaks of. By a
  // draw of its own, so that the rest of a seed is what it was.
  const inside_ = new Draw(seed * 86028121 + 17);
  const alias = inside_.chance(0.3) ? inside_.of(['bind x = y;', 'bind y = x;', 'flow from y to x;', 'assert constraint { x == y }']) : undefined;
  if (alias !== undefined) ways.push(`${alias} in C`);
  // The type may give y a number or a default: that is one design's, and a refinement is about every one. And a flow says of two values
  // what a binding does.
  const given = inside_.chance(0.35) ? inside_.of([' = 1.0', ' default = 1.0']) : '';
  if (given !== '') ways.push(`y${given} in C`);
  const flowing = inside_.chance(0.4);
  if (flowing) ways.push('each binding as a flow');
  // Or a part has that second name by its own body alone, whatever C gives x; one that has not is spoken of by y.
  const inBody = new Map<string, string>();
  const xOfType = alias === undefined && inside_.chance(0.5) ? inside_.of(['', ' = 1.0', ' default = 1.0', ' = z + 1.0', ' = z + 1.0']) : undefined;
  if (xOfType !== undefined) {
    for (const [of, parts] of [['M', ofM], ['S', ofS]] as const) for (const p of parts) {
      // A variation holds nothing but its variants.
      if (p.type !== 'C' || p.is === undefined || !('var' in p.is) || p.path.includes('.') || p.path === 'v' || !inside_.chance(0.75)) continue;
      inBody.set(`${of} ${p.path}`, inside_.of(['bind x = y;', 'bind y = x;', 'flow from y to x;', 'flow from x to y;']));
      ways.push(`${inBody.get(`${of} ${p.path}`)} in ${of}::${p.path}, of x${xOfType}`);
    }
  }
  /** The name the value at `path` of an `of` is spoken of by. */
  const called = (of: string, path: string): string => {
    const [first, ...rest] = path.split('.');
    const at = of === 'S' && (first === 'm' || first === 'n') ? `M ${rest.join('.')}` : `${of} ${path}`;
    return inBody.has(at) && inside_.chance(0.6) ? 'x' : 'y';
  };
  /** The same of a contract, from its subject. */
  const calledIn = (c: Contract, p: string): string => {
    if (c.of !== 'C') return called(c.of, p);
    const places = made.filter((m) => m.contract === c);
    return places.length === 1 && places[0]!.holder !== 'C' ? called(places[0]!.holder === 'M' ? 'M' : 'S', places[0]!.path) : 'y';
  };
  const joins = (es: readonly Equal[]): string => es.map((e) => e.text.replace(/(\w[\w.]*)\.y\b/g, (_, p: string) => `${p}.${called(e.at === 'M' ? 'M' : 'S', p)}`)).join(' ');
  const text = [
    `part def C { attribute y : Real${given}; ${alias === undefined ? '' : `attribute x : Real; ${alias} `}${xOfType === undefined ? '' : `attribute z : Real; attribute x : Real${xOfType}; `}}`,
    `part def M { ${body(ofM, 'M')} ${joins(inM)} }`,
    `part def S { ${body(ofS, 'S')} ${joins(inS)} }`,
    ...(special ? [`part def H :> S { ${joins(inH)} }`] : []),
    ...(usage ? ['part w : S;'] : []),
    ...contracts.map((c) => `requirement ${c.name} { subject x : ${c.of}; ${c.assume ? clause('assume', c.assume, c) : ''} ${clause('require', c.need, c)} }`),
    ...satisfy,
  ].join('\n').replace(/\.y\b/g, (y) => (alias !== undefined && inside_.chance(0.5) ? '.x' : y))
    .replace(/bind (\w[\w.]*\.[xy]) = (\w[\w.]*\.[xy]);/g, (as, a: string, b: string) => (flowing ? `flow from ${b} to ${a};` : as));
  ways.push(...[...inM, ...inS, ...inH].map((e) => `${e.text} in ${e.at}`));

  /* The search. */
  const ask = (name: string, part: string): Truth[] | undefined => {
    const [root, ...rest] = part.split('::').flatMap((x) => x.split('.'));
    const at = rest.join('.');
    const contract = contracts.find((c) => c.name === name);
    const parts = root === 'M' ? ofM : root === 'S' || root === 'H' || root === 'w' ? ofS : undefined;
    if (contract === undefined || parts === undefined) return undefined;
    const kinds = root === 'M' ? ['M'] : root === 'S' ? ['S'] : [root!, 'S'];
    /** Every promise of a part of it, where it is: what is said of a type, at every part of that type. */
    const held = made.flatMap((m): { contract: Contract; path: string }[] => {
      const path = m.path.replace('::', '.');
      if (m.holder === 'C') return leaves(parts).map((p) => ({ contract: m.contract, path: p }));
      if (m.holder === 'M' && root !== 'M') return parts.filter((p) => p.type === 'M').map((p) => ({ contract: m.contract, path: join(p.path, path) }));
      return kinds.includes(m.holder) ? [{ contract: m.contract, path }] : [];
    });
    if (!held.some((h) => h.contract === contract && h.path === at)) return undefined;
    const joined = [
      ...(root === 'M' ? inM.map((e) => ({ base: '', of: e.of })) : parts.filter((p) => p.type === 'M').flatMap((p) => inM.map((e) => ({ base: p.path, of: e.of.map((x) => join(p.path, x)) as [string, string] })))),
      ...(root === 'M' ? [] : inS.map((e) => ({ base: '', of: e.of }))),
      ...(root === 'H' ? inH.map((e) => ({ base: '', of: e.of })) : []),
    ];
    const some = parts.some((p) => p.is !== undefined && 'oneOf' in p.is && !p.is.states);
    return (some ? [false, true] : [false]).map((all) => search(parts, held, joined, contract, at, all));
  };

  /** `all`: a part of several that states no number is all of them. */
  function search(parts: readonly Part[], held: readonly { contract: Contract; path: string }[], joined: readonly { base: string; of: [string, string] }[], contract: Contract, at: string, all: boolean): Truth {
    const by = new Map(parts.map((p) => [p.path, p]));
    type World = { v: Record<string, number>; one: Record<string, number>; none: Record<string, boolean> };
    /** The values at a part, each with its number among those of several; `undefined` where it is not there. */
    const valuesAt = (w: World, path: string): { value: number; which: number }[] | undefined => {
      const p = by.get(path)!;
      if (p.if.some((x) => w.none[x] === true)) return undefined;
      const { is } = p;
      if (is === undefined) return undefined;
      if ('var' in is) return [{ value: w.v[is.var]!, which: 0 }];
      if ('several' in is) return is.several.map((x, which) => ({ value: w.v[x]!, which }));
      if ('variantOf' in is) return w.one[is.variantOf] === Number(path.at(-1)) - 1 ? valuesAt(w, is.variantOf) : undefined;
      const of = valuesAt(w, is.oneOf);
      return of === undefined || (all && !is.states) ? of : [of[w.one[path]!]!];
    };
    const choices = (w: World, c: Clause, base: string): number[][] | undefined => {
      let out: number[][] = [[]];
      for (const x of c.at) {
        const vs = valuesAt(w, join(base, x));
        if (vs === undefined) return undefined;
        out = out.flatMap((o) => vs.map((v_) => [...o, v_.value]));
      }
      return out;
    };
    const holds = (w: World, c: Clause, base: string): boolean | undefined => choices(w, c, base)?.every((vs) => c.holds(vs));
    /** Which of the values at its part break a promise of one, by their number. */
    const breaks = (w: World, h: { contract: Contract; path: string }): number[] => {
      if (h.contract.of !== 'C') return holds(w, h.contract.need, h.path) === false ? [0] : [];
      return (valuesAt(w, h.path) ?? []).filter(({ value }) => (h.contract.assume === undefined || h.contract.assume.holds([value])) && !h.contract.need.holds([value])).map((x) => x.which);
    };
    const fits = (w: World, e: { of: [string, string] }): boolean => {
      const [a, b] = e.of.map((x) => valuesAt(w, x));
      return a === undefined || b === undefined || a.every((x) => b.every((y) => x.value === y.value));
    };
    /** The parts anything here speaks of; of the others one value is as good as another. */
    const spoken = new Set([
      ...held.flatMap((h) => [...h.contract.need.at, ...(h.contract.assume?.at ?? [])].map((x) => join(h.path, x))), ...joined.flatMap((e) => e.of),
    ].flatMap((path) => { const { is } = by.get(path)!; return [path, ...(is === undefined ? [] : 'oneOf' in is ? [is.oneOf] : 'variantOf' in is ? [is.variantOf] : [])]; }));
    const varsAt = (path: string): string[] => {
      const { is } = by.get(path)!;
      return is === undefined ? [] : 'var' in is ? [is.var] : 'several' in is ? is.several : varsAt('oneOf' in is ? is.oneOf : is.variantOf);
    };
    /** Each bound of a value, or of one it is joined to, a little either side, and far beyond, once so far that it makes up for another: a quarter is less than any sum of two needs. */
    const values = new Map<string, number[]>();
    const joinedTo = (x: string, seen = new Set([x])): Set<string> => {
      for (const e of joined) { const [a, b] = e.of.map(varsAt); for (const [from, to] of [[a!, b!], [b!, a!]]) if (from!.includes(x)) for (const y of to!) if (!seen.has(y)) joinedTo(y, seen.add(y)); }
      return seen;
    };
    for (const x of new Set(parts.flatMap((p) => varsAt(p.path)))) {
      const near_ = joinedTo(x);
      const of = held.flatMap((h) => [h.contract.need, ...(h.contract.assume ? [h.contract.assume] : [])].flatMap((c) => c.bounds.filter(([at_]) => varsAt(join(h.path, at_)).some((y) => near_.has(y))).map(([, k]) => k)));
      values.set(x, [...new Set([-50, 50, 200, ...of.flatMap((k) => [k - 0.25, k, k + 0.25])])]);
    }
    /** Every system of the parts `of`, by turns. */
    const systems = (of: readonly Part[], look: (w: World) => boolean | void): void => {
      const all_ = [...new Set(of.flatMap((p) => varsAt(p.path)))];
      const vars = [...new Set(of.filter((p) => spoken.has(p.path)).flatMap((p) => varsAt(p.path)))];
      const ones = [...new Set(of.flatMap((p) => (p.is === undefined ? [] : 'oneOf' in p.is ? [p.path] : 'variantOf' in p.is ? [p.is.variantOf] : [])))];
      const maybes = [...new Set(of.flatMap((p) => p.if))];
      const w: World = { v: Object.fromEntries(all_.map((x) => [x, 0])), one: {}, none: {} };
      let done = false;
      const value = (i: number): void => {
        if (i === vars.length) { done = look(w) === true; return; }
        for (const x of values.get(vars[i]!)!) { w.v[vars[i]!] = x; value(i + 1); if (done) return; }
      };
      const one = (i: number): void => {
        if (i === ones.length) { value(0); return; }
        for (const x of [0, 1]) { w.one[ones[i]!] = x; one(i + 1); if (done) return; }
      };
      const none = (i: number): void => {
        if (i === maybes.length) { one(0); return; }
        for (const x of [false, true]) { w.none[maybes[i]!] = x; none(i + 1); if (done) return; }
      };
      none(0);
    };
    const assumed = (w: World): boolean => contract.assume === undefined || holds(w, contract.assume, at) === true;

    // A part of the question is there: a system without it owes nothing.
    const asked = by.get(at);
    const there = (w: World): boolean => asked === undefined || asked.is === undefined || valuesAt(w, at) !== undefined;
    let can = false;
    const beside = held.filter((h) => !within(at, h.path));
    systems(parts, (w) => (can = there(w) && (asked?.if ?? []).every((x) => w.none[x] !== true) && joined.every((e) => fits(w, e)) && assumed(w) && beside.every((h) => breaks(w, h).length === 0)));

    const under = held.filter((h) => below(h.path, at));
    const near = under.filter((h) => !under.some((o) => below(h.path, o.path)));
    // What is written around it of two parts of it is so of every one of these too.
    const wired = joined.filter((e) => within(e.base, at) || e.of.every((x) => below(x, at)));
    const isRead = (path: string): boolean =>
      [...contract.need.at, ...(contract.assume?.at ?? [])].some((x) => join(at, x) === path) || near.some((h) => h.path === path || (h.contract.of !== 'C' && h.contract.need.at.some((x) => join(h.path, x) === path))) || wired.some((e) => e.of.includes(path));
    /** The parts with a name of their own that a value at `path` is, of those the text speaks of. */
    const namesOf = (w: World, path: string, which: number, every: boolean): string[] => {
      const names = parts.filter((p) => p.is !== undefined && (('oneOf' in p.is && p.is.oneOf === path && ((all && !p.is.states) || w.one[p.path] === which)) || ('variantOf' in p.is && p.is.variantOf === path && w.one[path] === Number(p.path.at(-1)) - 1)) && (every || isRead(p.path))).map((p) => p.path);
      return names.length > 0 ? names : [path];
    };
    const [sets, named] = [new Map<string, string[]>(), new Map<string, string[]>()];
    let [lacking, met] = [false, true];
    systems(parts.filter((p) => within(p.path, at)), (w) => {
      if (!there(w) || !wired.every((e) => fits(w, e)) || !assumed(w)) return;
      const kept = holds(w, contract.need, at);
      if (kept === undefined) lacking = true;
      if (met && near.some((h) => h.contract.assume !== undefined && holds(w, h.contract.assume, h.path) === false && near.every((o) => o === h || breaks(w, o).length === 0))) met = false;
      if (kept !== false) return;
      for (const [into, every] of [[sets, false], [named, true]] as const) {
        const broken = [...new Set(near.flatMap((h) => breaks(w, h).flatMap((which) => namesOf(w, h.path, which, every).map((x) => `${h.contract.name} on ${x}`))))].sort();
        into.set(broken.join('|'), broken);
      }
    });
    const cutSets = minimal([...sets.values()]);
    return { can, holds: !cutSets.some((s) => s.length === 0), met, lacking, cutSets, named: minimal([...named.values()]) };
  }
  return { text, ways, ask, loose: maybe !== undefined || v, asserted: alias?.startsWith('assert') === true };
}
