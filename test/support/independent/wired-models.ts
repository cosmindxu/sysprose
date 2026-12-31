/**
 * Small models in which something is said of a part from around it, by every way the text has for that, and what is true of them.
 *
 * An S has an a, a b and an e. What is said of its b is said in S, in one S of the model, or in the package; there directly, in a part, a
 * part of that, an action or a state that only wires others, or in a definition that is given the b as its own reference. It is said by a
 * reference that has the b as its value, by a subset of it, by a binding of a number or of the whole, by an end of a connection, an
 * interface or an allocation, by an assertion, or through a value that reads it; and what says it is an assertion or a number, of the one
 * who has the reference, of a narrower type, or of its body ({@link WAYS}).
 *
 * Whoever a reference, an end or a binding of wholes says is the b is the b (KerML 7.4.6, SysML v2 7.13.2): what its type and its body say
 * is said of the b, whatever type that is written with. So each statement is a relation over the numbers of the b, and ./linear decides
 * what follows. What a definition says holds of each of it. A `default` stands where nothing else gives the value (7.13.4).
 *
 * Some of it is said in a part that need not be there, `[0..1]` or `[0..*]`, or in one of two variants. Then there is a design with it and
 * one without: what is said for certain has to be so in both, and what is said to be possible in one ({@link wiredModel}).
 *
 * Nothing in this folder may import from `src/`: what is held to the tool must not be worked out by the tool.
 */
import { Draw } from './draw';
import { type Op, otherwise, plus, possible, range, type Relation, type Sum } from './linear';

/** A relation that is true. `given`: it is the number of a value, one that a part has of its own or its type, or one said from around it. */
interface Fact extends Relation { given?: 'own' | 'around' }

/** What a command says for certain. `row` is a relation, `place` the part it is said of: none for the type's. */
export type Answer =
  | { command: 'check' | 'smt' | 'literal'; word: string; row: string; place?: string }
  | { command: 'consistency'; word: string; asked: readonly string[]; withValues: boolean }
  | { command: 'bounds'; word: string; measure: string; sense: 'min' | 'max'; value?: number; asked: boolean }
  | { command: 'refine'; word: string }
  | { command: 'fault-tree'; word: string }
  | { command: 'solve'; word: 'feasible' | 'not feasible' };

/** One way in which something is said of `of`; one of `names` has to be read of it, or told as not read. */
export interface Said { way: string; of: string; names: readonly string[] }
export interface WiredModel { text: string; measures: string[]; ways: string[]; said: Said[]; settled: boolean; /** `undefined` where it is not worked out here. */ right: (a: Answer) => boolean | undefined }

const num = (n: number): string => `${n}.0`;
const one = (name: string, times = 1): Sum => ({ [name]: times });
const lit = (n: number): Sum => ({ '': n });
const is = (name: string, right: Sum, given?: Fact['given']): Fact => ({ left: one(name), op: '==', right, ...(given === undefined ? {} : { given }) });

interface Limit { text: (read: string) => string; of: (path: string) => Fact; twice: (read: string) => string; k: number }
/** Who is meant, in the words of the place: the b, an a and an e beside it, and the kind they are of. */
interface Site { b: string; a: string; e: string; K: string }
interface Way { defs?: string; text: string; names: string[]; says: (b: string, a: string) => Fact[] }

/** A type that is narrower by an assertion, or by a number. */
const small = (K: string, n: number, l: Limit, byNumber: boolean): string => `${K} def Small${n} :> B { ${byNumber ? `attribute :>> i = ${num(l.k)};` : `assert constraint x${n} { ${l.text('i')} }`} }`;
const says = (l: Limit, byNumber = false) => (b: string): Fact[] => [byNumber ? is(`${b}.i`, lit(l.k), 'around') : l.of(`${b}.i`)];
const link = (K: string): [string, string] => (K === 'port' ? ['interface', 'port'] : ['connection', K]);

/** Each way, as it is written where `s` is, with what it says of the b. `byNumber`: what is said is a number, and no limit. */
const WAYS: Record<string, (s: Site, n: number, l: Limit, byNumber: boolean) => Way> = {
  'a reference, whose owner asserts': ({ b, K }, n, l) => ({ text: `ref ${K} q${n} : B = ${b}; assert constraint x${n} { ${l.text(`q${n}.i`)} }`, names: [`x${n}`], says: says(l) }),
  'a reference of a narrower type': ({ b, K }, n, l, v) => ({ defs: small(K, n, l, v), text: `ref ${K} q${n} : Small${n} = ${b};`, names: [`q${n}`, `Small${n}`], says: says(l, v) }),
  'a reference with a body': ({ b, K }, n, l, v) => ({ text: `ref ${K} q${n} : B = ${b} { ${v ? `attribute :>> i = ${num(l.k)};` : `assert constraint x${n} { ${l.text('i')} }`} }`, names: [`q${n}`], says: says(l, v) }),
  'a subset with a body': ({ b, K }, n, l, v) => ({ text: `ref ${K} q${n} :> ${b} { ${v ? `attribute :>> i = ${num(l.k)};` : `assert constraint x${n} { ${l.text('i')} }`} }`, names: [`q${n}`], says: says(l, v) }),
  'a reference by ::> with a body': ({ b, K }, n, l, v) => ({ text: `ref ${K} q${n} : B ::> ${b} { ${v ? `attribute :>> i = ${num(l.k)};` : `assert constraint x${n} { ${l.text('i')} }`} }`, names: [`q${n}`], says: says(l, v) }),
  'a binding of numbers': ({ b, a }, n) => ({ text: `binding w${n} bind ${b}.i = ${a}.o;`, names: [`w${n}`], says: (of, from) => [is(`${of}.i`, one(`${from}.o`))] }),
  'a binding of numbers, turned round': ({ b, a }, n) => ({ text: `binding w${n} bind ${a}.o = ${b}.u;`, names: [`w${n}`], says: (of, from) => [is(`${of}.u`, one(`${from}.o`))] }),
  'a binding of wholes, one with a body': ({ b, K }, n, l, v) => ({ text: `ref ${K} q${n} : B { ${v ? `attribute :>> i = ${num(l.k)};` : `assert constraint x${n} { ${l.text('i')} }`} } binding w${n} bind q${n} = ${b};`, names: [`w${n}`, `q${n}`], says: says(l, v) }),
  'a binding of wholes, one narrower': ({ b, K }, n, l, v) => ({ defs: small(K, n, l, v), text: `ref ${K} q${n} : Small${n}; binding w${n} bind ${b} = q${n};`, names: [`w${n}`, `q${n}`, `Small${n}`], says: says(l, v) }),
  'a binding of wholes, the owner asserts': ({ b, K }, n, l) => ({ text: `ref ${K} q${n} : B; binding w${n} bind q${n} = ${b}; assert constraint x${n} { ${l.text(`q${n}.i`)} }`, names: [`x${n}`, `w${n}`], says: says(l) }),
  'a connection whose definition asserts': ({ b, a, K }, n, l) => ({
    defs: `${link(K)[0]} def Link${n} { end ${K} l${n} : B; end ${K} r${n} : A; assert constraint x${n} { l${n}.i <= r${n}.o + ${num(l.k)} } }`, text: `${link(K)[0]} c${n} : Link${n} connect ${b} to ${a};`, names: [`x${n}`, `c${n}`],
    says: (of, from) => [{ left: one(`${of}.i`), op: '<=', right: plus(one(`${from}.o`), lit(l.k)) }] }),
  'a connection whose definition binds': ({ b, a, K }, n) => ({
    defs: `${link(K)[0]} def Link${n} { end ${K} l${n} : B; end ${K} r${n} : A; binding w${n} bind l${n}.i = r${n}.o; }`, text: `${link(K)[0]} c${n} : Link${n} connect ${b} to ${a};`, names: [`w${n}`, `c${n}`],
    says: (of, from) => [is(`${of}.i`, one(`${from}.o`))] }),
  'an end of a narrower type': ({ b, e, K }, n, l, v) => ({ defs: `${small(K, n, l, v)} ${link(K)[0]} def Link${n} { end ${K} l${n} : Small${n}; end ${K} r${n} : Q; }`, text: `${link(K)[0]} c${n} : Link${n} connect ${b} to ${e};`, names: [`c${n}`, `l${n}`, `Small${n}`], says: says(l, v) }),
  'an end with a body': ({ b, e, K }, n, l) => ({ defs: `${link(K)[0]} def Link${n} { end ${K} l${n} : B { assert constraint x${n} { ${l.text('i')} } } end ${K} r${n} : Q; }`, text: `${link(K)[0]} c${n} : Link${n} connect ${b} to ${e};`, names: [`c${n}`, `l${n}`], says: says(l) }),
  'an end made narrower where it is used': ({ b, e, K }, n, l, v) => ({
    defs: `${small(K, n, l, v)} ${link(K)[0]} def Link${n} { end ${K} l${n} : B; end ${K} r${n} : Q; }`, text: `${link(K)[0]} c${n} : Link${n} { end ${K} l${n} : Small${n} ::> ${b}; end ${K} r${n} ::> ${e}; }`, names: [`c${n}`, `l${n}`, `Small${n}`], says: says(l, v) }),
  'an end of an allocation': ({ b, e, K }, n, l, v) => ({ defs: `${small(K, n, l, v)} allocation def Link${n} { end ${K} l${n} : Small${n}; end ${K} r${n} : Q; }`, text: `allocation c${n} : Link${n} allocate ${b} to ${e};`, names: [`c${n}`, `l${n}`, `Small${n}`], says: says(l, v) }),
  'a connection that asserts of what it connects': ({ b, e, K }, n, l) => ({ defs: `${link(K)[0]} def Link${n} { end ${K} l${n} : B; end ${K} r${n} : Q; }`, text: `${link(K)[0]} c${n} : Link${n} connect ${b} to ${e} { assert constraint x${n} { ${l.text(`${b}.i`)} } }`, names: [`x${n}`, `c${n}`], says: says(l) }),
  'an assertion': ({ b }, n, l) => ({ text: `assert constraint x${n} { ${l.text(`${b}.i`)} }`, names: [`x${n}`], says: says(l) }),
  'an assertion with its body from a definition': ({ b }, n, l) => ({ defs: `constraint def Lim${n} { in v : Real; ${l.text('v')} }`, text: `assert constraint x${n} : Lim${n} { in v = ${b}.i; }`, names: [`x${n}`, `Lim${n}`], says: says(l) }),
  'an assertion through a value': ({ b }, n, l) => ({ text: `attribute m${n} : Real = ${b}.i * 2.0; assert constraint x${n} { ${l.twice(`m${n}`)} }`, names: [`x${n}`, `m${n}`], says: says(l) }),
  'an assertion in an attribute': ({ b }, n, l) => ({ text: `attribute g${n} : Real { assert constraint x${n} { ${l.text(`${b}.i`)} } }`, names: [`x${n}`, `g${n}`], says: says(l) }),
};
/** The ways that name the b by a value of its type or of the one that has it; written in a package they would name a part of it. */
const PLACES = ['', 'part', 'part of a part', 'action', 'state', 'given to a definition', 'bound to a definition'] as const;

/** A place that need not be there, round the text of what is said in it. */
const PERHAPS: ((n: number, text: string) => string)[] = [
  (n, text) => `part z${n} [0..1] { ${text} }`,
  (n, text) => `part z${n} [0..*] { ${text} }`,
  (n, text) => `part z${n} [0..1] { part zz${n} { ${text} } }`,
  (n, text) => `variation part z${n} { variant part zz${n} { ${text} } variant part none${n}; }`,
];

interface Asked { name: string; of: 'S' | 'B'; read: string; op: Op; limit: number; by?: string }

/** Words for what is possible: right where one design has it. Each other word is of every design. */
const POSSIBLE = new Set(['refuted', 'consistent', 'feasible', 'not-refined', 'top-event-open', 'cut-sets', 'unbounded']);

/** A model and what is right of it, over the designs with each of the statements that need not be made and those without. */
export function wiredModel(seed: number): WiredModel {
  const all = oneOf(seed, new Set());
  const designs = [...Array(2 ** all.perhaps.length).keys()].map((k) => oneOf(seed, new Set(all.perhaps.filter((_, i) => (k >> i) % 2 === 1))));
  const right = (a: Answer): boolean | undefined => {
    const each = designs.map((m) => m.right(a)).filter((x) => x !== undefined);
    if (each.length === 0) return undefined;
    // An end is one of what there can be in all of them: it is reached in one, and passed in none.
    if (a.command === 'bounds' && a.word !== 'unbounded' && a.word !== 'vacuous') return each.includes(true) && designs.every((m) => m.right({ ...a, word: 'within' }) !== false);
    return POSSIBLE.has(a.word) ? each.includes(true) : each.every((x) => x);
  };
  return { ...all, settled: designs.some((m) => m.settled), right };
}

/** The model of `seed`, in the design that has those of its statements that need not be made which are in `made`. */
function oneOf(seed: number, made: ReadonlySet<number>): WiredModel & { perhaps: number[] } {
  const d = new Draw(seed);
  const perhaps: number[] = [];
  const K = d.of(['part', 'part', 'port']);
  const n9 = (): number => 1 + d.upTo(9);
  const limit = (): Limit => {
    const [op, k] = [d.of(['<=', '>='] as const), n9()];
    return { k, text: (read) => `${read} ${op} ${num(k)}`, twice: (read) => `${read} ${op} ${num(2 * k)}`, of: (path) => ({ left: one(path), op, right: lit(k) }) };
  };
  const maybe = <T>(p: number, what: () => T): T | undefined => (d.chance(p) ? what() : undefined);

  const defs: string[] = [];
  const texts: Record<'S' | 's1' | 's2' | '', string[]> = { S: [], s1: [], s2: [], '': [] };
  /** What is said in each S, and in one S or in the package. */
  const ofS: ((s: string) => Fact[])[] = [];
  const around: Fact[] = [];
  const said: Said[] = [];
  const ways: string[] = [];
  const count = d.of([1, 1, 2, 2, 3]);
  for (let n = 1; n <= count; n++) {
    const where = d.of(['S', 'S', 'S', 's1', '', ''] as const);
    const target = where === '' ? d.of(['s1', 's1', 's2', 'lamp']) : d.chance(0.85) ? 'b' : 'lamp';
    const site: Site = { K, b: target === 's1' || target === 's2' ? `${target}.b` : target, a: where === '' ? `${target === 'lamp' ? 's1' : target}.a` : 'a', e: where === '' ? `${target === 'lamp' ? 's1' : target}.e` : 'e' };
    const [way, place, l, byNumber] = [d.of(Object.keys(WAYS)), d.of(PLACES), limit(), d.chance(0.2)];
    const isGiven = place.endsWith('a definition');
    const w = WAYS[way]!(isGiven ? { K, b: `h${n}`, a: `f${n}`, e: `j${n}` } : site, n, l, byNumber);
    // The same limit as what is denied; and as one by a number that whoever says it has, which is released as any other.
    const [isDenied, byOwn] = [d.chance(0.15), d.chance(0.15)];
    const other = (text: string): string => (isDenied ? text.replace(/assert constraint (x\d+) \{ (\S+) ([<>])= (\S+) \}/, (_, x, read, op, k) => `assert not constraint ${x} { ${read} ${op === '<' ? '>' : '<'} ${k} }`)
      : byOwn ? text.replace(/assert constraint (x\d+) \{ i ([<>]=) (\S+) \}/, (_, x, op, k) => `attribute lim${n} : Real = ${k}; assert constraint ${x} { i ${op} lim${n} }`) : text);
    const isByOwn = !isDenied && byOwn && [w.text, w.defs ?? ''].some((text) => other(text) !== text);
    [w.text, w.defs] = [other(w.text), w.defs === undefined ? undefined : other(w.defs)];
    const says = (b: string, a: string): Fact[] => w.says(b, a).map((f) => (isByOwn ? { ...f, given: 'around' as const } : f));
    const perhapsIn = d.chance(0.25) ? d.of(PERHAPS) : undefined;
    if (perhapsIn !== undefined) perhaps.push(n);
    const isMade = perhapsIn === undefined || made.has(n);
    if (w.defs !== undefined) defs.push(w.defs);
    if (isGiven) defs.push(`part def Desk${n} { ref ${K} h${n} : B; ref ${K} f${n} : A; ref ${K} j${n} : Q; ${w.text} }`);
    const give = (ref: string, to: string): string => (place === 'given to a definition' ? `ref ${K} :>> ${ref} = ${to};` : `bind ${ref} = ${to};`);
    const inIt = isGiven ? `part zg${n} : Desk${n} { ${give(`h${n}`, site.b)} ${give(`f${n}`, site.a)} ${give(`j${n}`, site.e)} }` : w.text;
    texts[where].push(perhapsIn !== undefined ? perhapsIn(n, inIt) : place === '' ? w.text : isGiven ? `part z${n} : Desk${n} { ${give(`h${n}`, site.b)} ${give(`f${n}`, site.a)} ${give(`j${n}`, site.e)} }`
      : place === 'part of a part' ? `part z${n} { part zz${n} { ${w.text} } }` : `${place} z${n} { ${w.text} }`);
    const at = (s: string): [string, string] => (where === '' ? [site.b, site.a] : [target === 'b' ? `${s}.b` : 'lamp', `${s}.a`]);
    if (isMade) { if (where === 'S') ofS.push((s) => says(...at(s))); else around.push(...says(...at(where))); }
    const name = `${way}${byNumber ? ', a number' : ''}, in ${where === 'S' ? 'the type' : where === '' ? 'the package' : 'the part'}${place === '' ? '' : `, ${place}`}${target === 'lamp' ? ', of a part of the package' : ''}${isDenied ? ', denied' : isByOwn ? ', by a number of its own' : ''}${perhapsIn === undefined ? '' : ', that need not be there'}`;
    ways.push(name);
    for (const s of where === 'S' ? ['s1', 's2'] : [where === '' ? site.a.split('.')[0]! : where]) said.push({ way: name, of: at(s)[0].split('.')[0]!, names: [...w.names, `z${n}`] });
  }

  const isElse = [...around, ...ofS.flatMap((f) => f('s'))].some((f) => f.given !== undefined);
  const A = { o: d.of(['none', 'none', 'fixed', isElse ? 'fixed' : 'default'] as const), n: n9(), says: maybe(0.3, limit) };
  const B = { says: maybe(0.35, limit), on: d.of(['i', 'i', 'u'] as const), j: maybe(0.05, n9) };
  const ownO = (): number | undefined => (A.o === 'fixed' ? undefined : maybe(0.45, n9));
  const its = { s1: { o: ownO(), i: maybe(0.15, n9) }, s2: { o: ownO(), i: maybe(0.15, n9) }, lamp: { i: maybe(0.25, n9), says: maybe(0.4, limit) }, lampB: { i: maybe(0.5, n9) } };
  const y = maybe(0.5, limit);
  /** A reference that the type gives the lamp by default, and s2 another. */
  const r = maybe(0.25, () => d.chance(0.7));
  const reads = ['b.i', 'b.i', 't', 'y', 'b.u', ...(r === undefined ? [] : ['v', 'v'])];
  const ok = maybe(0.6, () => ({ read: d.of(reads), l: limit() }));
  const asked: Asked[] = [];
  const ask = (name: string, of: 'S' | 'B', read: string, by: string | undefined): void => { asked.push({ name, of, read, op: d.of(['<=', '>='] as const), limit: n9(), ...(by === undefined ? {} : { by }) }); };
  if (d.chance(0.7)) ask('qs', 'S', d.of(reads), d.of(['s1', 's1', 's1', 's2', undefined]));
  if (d.chance(0.6)) ask('qb', 'B', d.of(['i', 'i', 'u']), d.of(['s1.b', 's1.b', 's2.b', 'lamp', undefined, undefined]));

  const has = (what: string, n: number | undefined): string => (n === undefined ? '' : `attribute :>> ${what} = ${num(n)};`);
  const text = [
    `${K} def Q; ${K} def A { attribute o : Real${A.o === 'none' ? '' : `${A.o === 'default' ? ' default' : ''} = ${num(A.n)}`}; ${A.says ? `assert constraint { ${A.says.text('o')} }` : ''} }`,
    `${K} def B { attribute i : Real; attribute u : Real; ${B.j === undefined ? '' : `attribute j : Real :> i = ${num(B.j)};`} ${B.says ? `assert constraint { ${B.says.text(B.on)} }` : ''} }`,
    ...defs,
    `${K} lamp : B { ${has('i', its.lamp.i)} ${its.lamp.says ? `assert constraint { ${its.lamp.says.text('i')} }` : ''} } ${K} lampB : B { ${has('i', its.lampB.i)} }`,
    `part def S { ${K} a : A; ${K} b : B; ${K} e : Q; attribute t : Real = b.i; attribute y : Real; ${y ? `assert constraint { ${y.text('y')} }` : ''} ${r === undefined ? '' : `ref ${K} r : B default = lamp; attribute v : Real = r.i;`}
      ${ok ? `constraint ok { ${ok.l.text(ok.read)} }` : ''} ${texts.S.join(' ')} }`,
    ...(['s1', 's2'] as const).map((s) => `part ${s} : S { ${its[s].o === undefined ? '' : `${K} :>> a { ${has('o', its[s].o)} }`} ${its[s].i === undefined ? '' : `${K} :>> b { ${has('i', its[s].i)} }`} ${s === 's2' && r === true ? `ref ${K} :>> r = lampB;` : ''} ${texts[s].join(' ')} }`),
    ...texts[''],
    ...asked.map((q) => `requirement ${q.name} { subject x : ${q.of}; require constraint { x.${q.read} ${q.op} ${num(q.limit)} } } ${q.by === undefined ? '' : `satisfy ${q.name} by ${q.by};`}`),
  ].join('\n');

  const anA = (p: string, o?: number): Fact[] => [...(o !== undefined ? [is(`${p}.o`, lit(o), 'own')] : A.o === 'none' ? [] : [is(`${p}.o`, lit(A.n), 'own')]), ...(A.says ? [A.says.of(`${p}.o`)] : [])];
  const aB = (p: string, i?: number): Fact[] => [...(i === undefined ? [] : [is(`${p}.i`, lit(i), 'own')]), ...(B.j === undefined ? [] : [is(`${p}.i`, lit(B.j), 'own')]), ...(B.says ? [B.says.of(`${p}.${B.on}`)] : [])];
  const anS = (s: string, o?: number, i?: number): Fact[] => [
    ...anA(`${s}.a`, o), ...aB(`${s}.b`, i), is(`${s}.t`, one(`${s}.b.i`)), ...(y ? [y.of(`${s}.y`)] : []), ...ofS.flatMap((f) => f(s)),
    ...(r === undefined ? [] : [is(`${s}.v`, one(`${s === 's2' && r ? 'lampB' : 'lamp'}.i`))])];
  /** All that is true of what there is. */
  const stated: Fact[] = [...anS('s1', its.s1.o, its.s1.i), ...anS('s2', its.s2.o, its.s2.i), ...aB('lamp', its.lamp.i), ...(its.lamp.says ? [its.lamp.says.of('lamp.i')] : []), ...aB('lampB', its.lampB.i), ...around];
  /** And of one more of each type, of which nothing is said but by the type. */
  const S0 = anS('S0'), B0 = aB('B0');
  const without = (all: readonly Fact[], ...given: Fact['given'][]): Fact[] => all.filter((f) => f.given === undefined || !given.includes(f.given));
  const can = (...of: (readonly Relation[])[]): boolean => possible(of.flat());
  const settled = can(stated);

  const partOf = (name: string): string => name.split('.')[0]!;
  const namesIn = (x: Relation): string[] => [...Object.keys(x.left), ...Object.keys(x.right)].filter((k) => k !== '');
  /** What has to do with one of `from`: two numbers that nothing links are no matter of each other. */
  const joinedTo = (from: readonly string[], all: readonly Relation[]): Relation[] => {
    const names = new Set(from);
    for (let more = true; more; ) {
      more = false;
      for (const x of all) if (namesIn(x).some((k) => names.has(k))) for (const k of namesIn(x)) if (!names.has(k)) { names.add(k); more = true; }
    }
    return all.filter((x) => namesIn(x).some((k) => names.has(k)));
  };
  /** What has to hold for there to be the part that `name` is in: what is said of a number of it, or of one that such a one is linked with. */
  const wholeOf = (name: string, all: readonly Relation[]): Relation[] => joinedTo([...new Set([name, ...all.flatMap(namesIn)])].filter((n) => partOf(n) === partOf(name)), all);
  const holds = (w: readonly Relation[], c: Relation): boolean => otherwise(c).every((o) => !can(w, [o]));
  const placesOf = (type: 'S' | 'B'): string[] => (type === 'S' ? ['s1', 's2'] : ['s1.b', 's2.b', 'lamp', 'lampB']);
  const relation = (row: string, place: string): Relation | undefined => {
    if (row === 'S::ok') return ok?.l.of(`${place}.${ok.read}`);
    const q = asked.find((x) => x.name === row);
    return q && { left: one(`${place}.${q.read}`), op: q.op, right: lit(q.limit) };
  };
  /** What a requirement asks: of the one it is said to be met by, or of each of the type. */
  const askedOf = (q: Asked): Relation[] => (q.by === undefined ? placesOf(q.of) : [q.by]).map((p) => relation(q.name, p)!);

  const right = (a: Answer): boolean | undefined => {
    if (a.command === 'solve') {
      const all = [...asked.flatMap(askedOf), ...(ok ? placesOf('S').map((p) => relation('S::ok', p)!) : [])];
      const more = [...asked.filter((q) => q.by === undefined).map((q) => relation(q.name, `${q.of}0`)!), ...(ok ? [relation('S::ok', 'S0')!] : [])];
      if (a.word === 'feasible') return can(stated, all);
      return !can(stated, all) ? true : can(stated, all, S0, B0, more) ? false : undefined;
    }
    if (a.command === 'bounds') {
      const all = [...stated, ...(a.asked ? asked.flatMap(askedOf) : [])];
      const [whole, joined] = [wholeOf(a.measure, all), joinedTo([a.measure], all)];
      if (a.word === 'vacuous') return !can(whole) ? true : can(all) ? false : undefined;
      if (a.word === 'within' && !can(all)) return undefined;
      // Where the part cannot be, no end of a number of it is right; where only another one cannot be, it is not judged.
      const there = range(a.measure, joined);
      const end = a.sense === 'min' ? there?.low : there?.high;
      if (a.word === 'within') return there === undefined || (end !== undefined && (a.sense === 'min' ? end.at >= a.value! : end.at <= a.value!));
      const isEnd = there !== undefined && (a.word === 'unbounded' ? end === undefined : end !== undefined && end.at === a.value);
      return can(whole) ? isEnd : false;
    }
    if (a.command === 'consistency') {
      const [here, of] = [a.withValues ? stated : without(stated, 'own', 'around'), asked.filter((q) => a.asked.includes(q.name))];
      if (of.length === 0) return undefined;
      if (can(here, of.flatMap(askedOf))) return a.word === 'consistent' ? true : of.every((q) => q.by !== undefined) || can(here, a.withValues ? without([...S0, ...B0], 'own') : without([...S0, ...B0], 'own', 'around'), of.map((q) => relation(q.name, `${q.of}0`)!)) ? false : undefined;
      return a.word === 'inconsistent';
    }
    if (a.command === 'refine' || a.command === 'fault-tree') {
      const [top, sub] = [asked.find((q) => q.name === 'qs'), asked.find((q) => q.name === 'qb')];
      if (top?.by === undefined || sub?.by !== `${top.by}.b`) return undefined;
      const [owed, promised] = [relation('qs', top.by)!, [relation('qb', sub.by)!]];
      /** Can what is owed be broken: with every number, but for those a part has of its own, and by what is no number. */
      const broken = (kept: readonly Relation[]): boolean[] => [stated, without(stated, 'own'), without(stated, 'own', 'around')].map((w) => otherwise(owed).some((o) => can(w, kept, [o])));
      const [all, given] = broken(promised);
      const isNone = !can(wholeOf(`${top.by}.t`, [...stated, ...promised]));
      switch (a.word) {
        case 'vacuous': return isNone ? true : can(stated, promised) ? false : undefined;
        case 'not-refined': case 'top-event-open': return all! ? true : given! ? undefined : false;
        case 'refined': return isNone ? false : all! ? false : broken(promised)[2] ? undefined : true;
        case 'no-cut-set': return isNone ? false : broken([])[0]! ? false : broken([])[2] ? undefined : true;
        case 'cut-sets': return isNone || all! ? false : broken([])[0] ? true : broken([])[1] ? undefined : false;
        default: return undefined;
      }
    }
    if (!settled) return undefined;
    const type = a.row === 'S::ok' ? 'S' : asked.find((q) => q.name === a.row)?.of;
    if (type === undefined || (a.place !== undefined && !placesOf(type).includes(a.place))) return undefined;
    const every = a.place === undefined ? [...placesOf(type), `${type}0`] : [a.place];
    const world = a.place === undefined ? [...stated, ...S0, ...B0] : stated;
    if (!can(world)) return undefined;
    const of = relation(a.row, every.at(-1)!);
    if (of === undefined) return undefined;
    switch (a.word) {
      case 'satisfied': case 'holds-at-default': return holds(world, of);
      case 'violated': return !can(world, [of]);
      case 'proved': case 'holds-at-values': return every.every((p) => holds(world, relation(a.row, p)!));
      case 'refuted': return every.some((p) => !holds(world, relation(a.row, p)!));
      case 'vacuous': return false;
      default: return undefined;
    }
  };
  return { perhaps, text, measures: ['s1.b.i', 's1.y', 's2.b.i', 'lamp.i', 's1.a.o'], ways, said, settled, right };
}
