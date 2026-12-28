/**
 * Systems with promises at more than one level, and of several parts at once, drawn from a seed; with what may be said of each: worked
 * out by ./system-formulas over all real values, for each way its parts can be one of several, a variant, or not there.
 *
 * What the text says:
 *  - a promise (a requirement a part satisfies, SysML 7.21.4) made of a part of a type is one of that part in every system that has the
 *    type; one of `part cs : C[2]` is one of each value, and so of `part d1 : C[1] :> cs`, whose value is one of these (KerML 7.3.4.4);
 *    a variation is one of its variants (SysML 7.6.7), and a promise of it is one of whichever that is;
 *  - a subset that states no number inherits that of what it subsets (SysML 7.6.3), and is then all of it: whatever is said of a system
 *    with such a part is held to both readings, as one of them and as all;
 *  - a part with `[0..1]` may not be there, and nothing that names it says anything then;
 *  - a number of the package, joined to a value by a binding, a flow or an assertion, is that value's in every system;
 *  - a part whose asserted quotient has no value, or not the one asserted, is in no system (`x / 0` has none, by the operators of KerML);
 *  - what C says of two of its features is so of each part of it: they are one value there, whatever is promised.
 *
 * What is asked is what the tool says it answers. Of what a system owes: whether a system can be built at all in which every other
 * part, at any depth, keeps what is promised of it, with all the wiring; and if so, whether the nearest promises below it, with the
 * wiring in it (and what two parts of it are joined to in turn outside), leave no system that breaks what it owes, and none in which one of them assumes what is not so while the others keep
 * theirs. Which of these promises, broken together, let it break is worked out set by set ({@link Truth.cutSets}); a value
 * of `cs` that has a name the text speaks of counts by that name.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';
import { all as every, any, is, not, num, plus, pointAt, val, type Formula, type Op } from './system-formulas';

/** What a requirement says of the values at the places it names, from its subject: of each choice of one value a place. */
interface Clause { at: string[]; text: (of: (place: string) => string) => string; said: (values: readonly string[]) => Formula }
const atom = (at: string, op: string, k: number): Clause => ({ at: [at], text: (of) => `${of(at)} ${op} ${k}.0`, said: ([v]) => is(val(v!), op as Op, num(k)) });
const sum = (a: string, b: string, op: string, k: number): Clause => ({ at: [a, b], text: (of) => `${of(a)} + ${of(b)} ${op} ${k}.0`, said: ([v, w]) => is(plus(val(v!), val(w!)), op as Op, num(k)) });
const both = (word: 'and' | 'or', a: Clause, b: Clause): Clause => ({
  at: [...a.at, ...b.at],
  text: (of) => `(${a.text(of)}) ${word} (${b.text(of)})`,
  said: (vs) => (word === 'and' ? every : any)(a.said(vs.slice(0, a.at.length)), b.said(vs.slice(a.at.length))),
});

interface Contract { name: string; of: 'C' | 'M' | 'S'; assume?: Clause; need: Clause }
/** Made of the part at `path` of each `holder`: of each of the type itself where it is empty. */
interface Made { contract: Contract; holder: string; path: string }

/** A part of a system: one value, the two of `[2]`, one of these, or the variants of one. */
type Is = { var: string } | { several: [string, string] } | { oneOf: string; states: boolean } | { variantOf: string };
interface Part { path: string; type: 'C' | 'M'; is?: Is; /** The parts it is there with, itself too, that may not be. */ if: string[] }
/** A value of each M or S that is a number of the package. */
interface Fixed { at: 'M' | 'S'; place: string; k: number; text: string }
interface Equal { text: string; at: string; of: [string, string]; how: string }

export interface Truth {
  /** Can a system be built with every promise but what it owes and what it is in owes? */
  can: boolean;
  /** Do the numbers the text gives with `=` contradict each other by themselves? Then no system is as it says, whatever is promised. */
  clash: boolean;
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
  /** Is a value joined to a number of the package? */
  numbered: boolean;
  /** Is there a part that cannot be, for a quotient that has no value? That there is no system is then rightly left open. */
  divided: boolean;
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

/** What a part says of its a and b, and whether there can be such a part. */
const DIVIDED: readonly { text: string; can: boolean }[] = [
  { text: 'attribute q : Real = b / a; assert constraint { q < 0.0 }', can: true },
  { text: 'attribute q : Real = b / a; bind a = b; assert constraint { q < 0.0 }', can: false },
  { text: 'attribute q : Real = b / a; bind a = b; assert constraint { q > 0.0 }', can: true },
  { text: 'attribute q : Real = b / a; assert constraint { a == 0.0 }', can: true },
  { text: 'attribute q : Real = b / a; assert constraint { a == 0.0 } assert constraint { q <= 1.0 }', can: false },
  { text: 'assert constraint { a == 0.0 } assert constraint { b / a <= 1.0 }', can: false },
  { text: 'assert constraint { a == 0.0 } assert constraint { a == 0.0 or b / a <= 1.0 }', can: true },
  { text: 'attribute q : Real = if a == 0.0 ? 0.0 else b / a; assert constraint { a == 0.0 } assert constraint { q <= 1.0 }', can: true },
];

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
  // A value of S, or of M, may be joined to a number of the package. By a draw of its own again.
  const numbers = new Draw(seed * 15485863 + 41);
  const fixed: Fixed[] = [];
  if (numbers.chance(0.25)) {
    const [of, at] = numbers.chance(0.75) ? [ofS, 'S' as const] : [ofM, 'M' as const];
    const free = leaves(of).filter((p) => !/^(?:cs|ks|.*\.ks)$/.test(p) && !p.startsWith('v'));
    const place = numbers.of(free);
    const ways_ = ['bind @ = g;', 'bind g = @;', 'flow from g to @;', 'assert constraint { @ == g }'];
    const way = isNamed(of, place) ? ways_[3]! : numbers.of(ways_);
    fixed.push({ at, place, k: numbers.of([1, 2, 2, 3]), text: way.replace('@', `${place}.y`) });
    ways.push(`${way.replace('@', `${place}.y`)} in ${at}, g = ${fixed[0]!.k}`);
  }
  // A part of M or of S that nothing else speaks of, with a quotient: where it divides by 0 the quotient has no value, and what is
  // asserted of it does not hold. By a draw of its own again.
  const quotients = new Draw(seed * 67867967 + 31);
  const apart = quotients.chance(0.25) ? { at: maybe === 'm' ? 'S' : quotients.of(['M', 'S', 'S']), ...quotients.of(DIVIDED) } : undefined;
  if (apart !== undefined) ways.push(`${apart.text} in a part of ${apart.at}`);
  const apartIn = (at: string): string => (apart?.at === at ? ' part z : Z;' : '');
  const fixedIn = (at: string): string => fixed.filter((f) => f.at === at).map((f) => ` ${f.text}`).join('');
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
    ...fixed.map((f) => `attribute g : Real = ${f.k}.0;`),
    `part def C { attribute y : Real${given}; ${alias === undefined ? '' : `attribute x : Real; ${alias} `}${xOfType === undefined ? '' : `attribute z : Real; attribute x : Real${xOfType}; `}}`,
    `part def M { ${body(ofM, 'M')} ${joins(inM)}${fixedIn('M')}${apartIn('M')} }`,
    ...(apart === undefined ? [] : [`part def Z { attribute a : Real; attribute b : Real; ${apart.text} }`]),
    `part def S { ${body(ofS, 'S')} ${joins(inS)}${fixedIn('S')}${apartIn('S')} }`,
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
    const given_ = fixed.flatMap((f) => (f.at === root || (f.at === 'S' && root !== 'M') ? [f] : f.at === 'M' ? parts.filter((p) => p.type === 'M').map((p) => ({ ...f, place: join(p.path, f.place) })) : []));
    const some = parts.some((p) => p.is !== undefined && 'oneOf' in p.is && !p.is.states);
    const cannot = apart !== undefined && !apart.can && (root !== 'M' || apart.at === 'M');
    return (some ? [false, true] : [false]).map((all) => search(parts, held, joined, given_, contract, at, all)).map((t) => (cannot ? { ...t, can: false } : t));
  };

  /** `all`: a part of several that states no number is all of them. */
  function search(parts: readonly Part[], held: readonly { contract: Contract; path: string }[], joined: readonly { base: string; of: [string, string] }[], given_: readonly { place: string; k: number }[], contract: Contract, at: string, all: boolean): Truth {
    const by = new Map(parts.map((p) => [p.path, p]));
    /** Which of the values of several a part is, and which part is not there. */
    type Shape = { one: Record<string, number>; none: Record<string, boolean> };
    /** The values at a part, each with its number among those of several; `undefined` where it is not there. */
    const valuesAt = (w: Shape, path: string): { value: string; which: number }[] | undefined => {
      const p = by.get(path)!;
      if (p.if.some((x) => w.none[x] === true)) return undefined;
      const { is: what } = p;
      if (what === undefined) return undefined;
      if ('var' in what) return [{ value: what.var, which: 0 }];
      if ('several' in what) return what.several.map((value, which) => ({ value, which }));
      if ('variantOf' in what) return w.one[what.variantOf] === Number(path.at(-1)) - 1 ? valuesAt(w, what.variantOf) : undefined;
      const of = valuesAt(w, what.oneOf);
      return of === undefined || (all && !what.states) ? of : [of[w.one[path]!]!];
    };
    const said = (w: Shape, c: Clause, base: string): Formula | undefined => {
      let out: string[][] = [[]];
      for (const x of c.at) {
        const vs = valuesAt(w, join(base, x));
        if (vs === undefined) return undefined;
        out = out.flatMap((o) => vs.map((v_) => [...o, v_.value]));
      }
      return every(...out.map((vs) => c.said(vs)));
    };
    /** What is so where a promise is kept: of each value at its part, by their number. */
    const keeps = (w: Shape, h: { contract: Contract; path: string }): { which: number; kept: Formula }[] => {
      const { need, assume, of } = h.contract;
      if (of !== 'C') { const kept = said(w, need, h.path); return kept === undefined ? [] : [{ which: 0, kept }]; }
      return (valuesAt(w, h.path) ?? []).map(({ value, which }) => ({ which, kept: assume === undefined ? need.said([value]) : any(not(assume.said([value])), need.said([value])) }));
    };
    const allKept = (w: Shape, of: readonly { contract: Contract; path: string }[]): Formula[] => of.flatMap((h) => keeps(w, h).map((x) => x.kept));
    const fits = (w: Shape, e: { of: [string, string] }): Formula => {
      const [a, b] = e.of.map((x) => valuesAt(w, x) ?? []);
      return every(...a!.flatMap((x) => b!.map((y) => is(val(x.value), '==', val(y.value)))));
    };
    const isGiven = (w: Shape, f: { place: string; k: number }): Formula => every(...(valuesAt(w, f.place) ?? []).map((v_) => is(val(v_.value), '==', num(f.k))));
    /** Every shape of the parts `of`. */
    const shapes = (of: readonly Part[]): Shape[] => {
      const ones = [...new Set(of.flatMap((p) => (p.is === undefined ? [] : 'oneOf' in p.is && !(all && !p.is.states) ? [p.path] : 'variantOf' in p.is ? [p.is.variantOf] : [])))];
      const maybes = [...new Set(of.flatMap((p) => p.if))];
      const each = <T>(names: readonly string[], of_: readonly T[]): Record<string, T>[] => names.reduce<Record<string, T>[]>((out, x) => out.flatMap((o) => of_.map((v_) => ({ ...o, [x]: v_ }))), [{}]);
      return each(maybes, [false, true]).flatMap((none) => each(ones, [0, 1]).map((one) => ({ one, none })));
    };
    const possible = (of: readonly Formula[]): boolean => pointAt(of) !== undefined;

    // A part of the question is there: a system without it owes nothing.
    const asked = by.get(at);
    const there = (w: Shape): boolean => asked === undefined || asked.is === undefined || valuesAt(w, at) !== undefined;
    /** What the system assumes; `undefined` where that names a part that is not there. */
    const assumed = (w: Shape): Formula | undefined => (contract.assume === undefined ? every() : said(w, contract.assume, at));
    const beside = held.filter((h) => !within(at, h.path));
    const can = shapes(parts).some((w) => {
      const a = assumed(w);
      return a !== undefined && there(w) && (asked?.if ?? []).every((x) => w.none[x] !== true) && possible([...joined.map((e) => fits(w, e)), ...given_.map((f) => isGiven(w, f)), a, ...allKept(w, beside)]);
    });

    // What C, or a part in its own body, is given with `=`, beside the number of the package.
    const ones = given_.length === 0 ? [] : parts.filter((p) => p.type === 'C' && (given === ' = 1.0' || (xOfType === ' = 1.0' && [...inBody.keys()].some((k_) => (k_.startsWith('S ') ? `S ${p.path}` : `M ${p.path.replace(/^[mn]\./, '')}`) === k_))));
    const clash = ones.length > 0 && !shapes(parts).some((w) => possible([...joined.map((e) => fits(w, e)), ...given_.map((f) => isGiven(w, f)), ...ones.map((p) => isGiven(w, { place: p.path, k: 1 }))]));

    const under = held.filter((h) => below(h.path, at));
    const near = under.filter((h) => !under.some((o) => below(h.path, o.path)));
    // What is written around it of two parts of it is so of every one of these too; and so is what comes of that by a part outside that
    // is there for certain: k is j where both are c.
    const certain = (x: string): boolean => by.get(x)!.if.length === 0 && !(by.get(x)!.is !== undefined && 'variantOf' in by.get(x)!.is!);
    const nextTo = (x: string): string[] => joined.flatMap((e) => (e.of[0] === x ? [e.of[1]] : e.of[1] === x ? [e.of[0]] : [])).flatMap((y) => [y, ...parts.filter((p) => p.is !== undefined && 'oneOf' in p.is && p.is.oneOf === y).map((p) => p.path)]);
    const around = (x: string): Set<string> => {
      const seen = new Set(nextTo(x).filter((y) => !within(y, at) && certain(y)));
      for (const y of seen) for (const z of nextTo(y)) if (!within(z, at) && certain(z)) seen.add(z);
      return seen;
    };
    const across = parts.filter((p) => below(p.path, at)).flatMap(({ path: x }) => {
      const seen = around(x);
      return [...new Set([...seen].flatMap(nextTo))].filter((y) => below(y, at) && y > x).map((y) => ({ base: '', of: [x, y] as [string, string] }));
    });
    const numbered = given_.flatMap((f) => (below(f.place, at) ? [f] : parts.filter((p) => below(p.path, at) && around(p.path).has(f.place)).map((p) => ({ place: p.path, k: f.k }))));
    const wired = [...joined.filter((e) => within(e.base, at) || e.of.every((x) => below(x, at))), ...across];
    const isRead = (path: string): boolean =>
      [...contract.need.at, ...(contract.assume?.at ?? [])].some((x) => join(at, x) === path) || near.some((h) => h.path === path || (h.contract.of !== 'C' && h.contract.need.at.some((x) => join(h.path, x) === path))) || wired.some((e) => e.of.includes(path)) || numbered.some((f) => f.place === path);
    /** The parts with a name of their own that a value at `path` is, of those the text speaks of. */
    const namesOf = (w: Shape, path: string, which: number, any_: boolean): string[] => {
      const names = parts.filter((p) => p.is !== undefined && (('oneOf' in p.is && p.is.oneOf === path && ((all && !p.is.states) || w.one[p.path] === which)) || ('variantOf' in p.is && p.is.variantOf === path && w.one[path] === Number(p.path.at(-1)) - 1)) && (any_ || isRead(p.path))).map((p) => p.path);
      return names.length > 0 ? names : [path];
    };
    const [sets, named]: [string[][], string[][]] = [[], []];
    let [lacking, met] = [false, true];
    for (const w of shapes(parts.filter((p) => within(p.path, at)))) {
      const a = assumed(w);
      if (!there(w) || a === undefined) continue;
      const base = [...wired.map((e) => fits(w, e)), ...numbered.map((f) => isGiven(w, f)), a];
      const kept = said(w, contract.need, at);
      if (kept === undefined) lacking ||= possible(base);
      for (const h of near) {
        const assumes = h.contract.assume === undefined ? undefined : said(w, h.contract.assume, h.path);
        if (assumes !== undefined && met && possible([...base, not(assumes), ...allKept(w, near.filter((o) => o !== h))])) met = false;
      }
      if (kept === undefined) continue;
      // As many promises as can be are kept where what is owed is broken; the others are a set of the fewest. Then again, with one of each set found kept.
      const promises = near.flatMap((h) => keeps(w, h).map((x) => ({ ...x, h })));
      const breaking = [...base, not(kept)];
      while (possible(breaking)) {
        const holds: Formula[] = [];
        const broken = promises.filter((x) => { const so = possible([...breaking, ...holds, x.kept]); if (so) holds.push(x.kept); return !so; });
        for (const [into, any_] of [[sets, false], [named, true]] as const) into.push([...new Set(broken.flatMap((x) => namesOf(w, x.h.path, x.which, any_).map((n_) => `${x.h.contract.name} on ${n_}`)))].sort());
        if (broken.length === 0) break;
        breaking.push(any(...broken.map((x) => x.kept)));
      }
    }
    const cutSets = minimal(sets);
    return { can, clash, holds: !cutSets.some((x) => x.length === 0), met, lacking, cutSets, named: minimal(named) };
  }
  return { text, ways, ask, loose: maybe !== undefined || v, asserted: alias?.startsWith('assert') === true, numbered: fixed.length > 0, divided: apart?.can === false };
}
