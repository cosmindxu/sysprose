/**
 * Small models of parts that are linked with each other, and what is true of them.
 *
 * An A has two numbers, a B is an A of which more is said, and a W has an A of its own and a reference to one. The parts of the model give
 * numbers and references other values than their types do, by every way the text has for it, are bound to each other, take what flows from
 * each other, and are told apart from what their types say by assertions, some of which use a function. What is true is worked out with
 * ./linear: each part is its own unknowns, and a part that is another has the same.
 *
 * - A default is the value of whatever is given no other, by a redefinition, a binding, a flow or a part that takes its place; an assertion
 *   gives none (SysML v2 §7.13.4).
 * - What flows into a feature is its value once it has arrived. An answer has to be right before that and after it.
 * - A word about a type is right where it is of each W of the model and of one of which nothing more is said.
 *
 * Nothing in this folder may import from `src/`: what is held to the tool must not be worked out by the tool.
 */
import { Draw } from './draw';
import { type Op, otherwise, plus, possible, range, type Relation, type Sum } from './linear';

/** A number of its own (`= 3.0`), one unless told otherwise (`default = 3.0`), a sum (`= x + 3.0`), or none. */
type Given = { is: 'fixed' | 'default' | 'sum'; n: number } | undefined;
interface Said { text: string; relations: Relation[] }
interface AThing { name: string; narrow: boolean; x: Given; y: Given }
interface WThing { name: string; px: Given; link: { to: string } | { narrow: true } | undefined; s: Given }
interface Asked { name: string; of: 'A' | 'W'; read: string; op: Op; limit: number; by: string; /** What the satisfy says of the limit. */ there?: number }

/** What a command says for certain. `row` is a relation, `place` the part it is said of: none for the type's. */
export type Answer =
  | { command: 'check' | 'smt' | 'literal'; word: string; row: string; place?: string }
  | { command: 'consistency'; word: string; type: string; asked: readonly string[]; withValues: boolean }
  | { command: 'bounds'; word: string; measure: string; sense: 'min' | 'max'; value?: number; asked: boolean }
  | { command: 'solve'; word: 'feasible' };
export interface LinkedModel { text: string; measures: string[]; /** `undefined` where it is not worked out here. */ right: (a: Answer) => boolean | undefined; settled: boolean }

const num = (n: number): string => `${n < 0 ? '-' : ''}${Math.abs(n)}.0`;
const one = (name: string): Sum => ({ [name]: 1 });
const lit = (n: number): Sum => ({ '': n });
const is = (name: string, right: Sum): Relation => ({ left: one(name), op: '==', right });
const words = (g: Given, over: string): string => (g === undefined ? '' : g.is === 'fixed' ? ` = ${num(g.n)}` : g.is === 'default' ? ` default = ${num(g.n)}` : ` = ${over} + ${num(g.n)}`);

export function linkedModel(seed: number): LinkedModel {
  const d = new Draw(seed);
  const small = (): number => d.upTo(10);
  const given = (kinds: readonly ('fixed' | 'default' | 'sum' | 'none')[]): Given => { const k = d.of(kinds); return k === 'none' ? undefined : { is: k, n: small() }; };
  /** An assertion over `read`, by a function in one of four. */
  const said = (read: string, at: (p: string) => string = (p) => p): Said => {
    if (d.chance(0.25)) { const n = 2 + small(); return { text: `NumericalFunctions::abs(${at(read)}) <= ${num(n)}`, relations: [{ left: one(read), op: '<=', right: lit(n) }, { left: one(read), op: '>=', right: lit(-n) }] }; }
    const [op, n] = [d.of(['<=', '>='] as const), small()];
    return { text: `${at(read)} ${op} ${num(op === '<=' ? n + 4 : n - 4)}`, relations: [{ left: one(read), op, right: lit(op === '<=' ? n + 4 : n - 4) }] };
  };
  const maybe = <T>(p: number, what: () => T): T | undefined => (d.chance(p) ? what() : undefined);

  const A = { x: given(['fixed', 'default', 'default', 'none']), y: given(['sum', 'sum', 'default', 'none']), says: maybe(0.3, () => said(d.of(['x', 'y']))) };
  const B = { x: A.x?.is === 'fixed' ? undefined : maybe(0.5, (): Given => ({ is: 'fixed', n: small() })), says: maybe(0.6, () => said(d.of(['x', 'y']))) };
  const W = { r: maybe(0.35, () => 'a'), s: given(['sum', 'sum', 'none']), says: maybe(0.3, () => said(d.of(['p.x', 'r.x', 'r.y', 's']))), ok: { read: d.of(['s', 'p.x', 'r.x', 'r.y', 'p.y']), op: d.of(['<=', '>='] as const), n: small() } };
  const own = (g: Given): Given => (g?.is === 'default' || g === undefined ? maybe(0.45, (): Given => ({ is: 'fixed', n: small() })) : undefined);
  const as: AThing[] = ['a', 'b'].map((name) => { const narrow = d.chance(0.3); return { name, narrow, x: narrow && B.x !== undefined ? undefined : own(A.x), y: own(A.y) }; });
  const beside: string[] = [];
  /** The numbers whose default gives way. */
  const given2 = new Set<string>();
  const facts: Relation[] = [];
  const ws: WThing[] = ['w1', 'w2'].map((name) => ({ name, px: own(A.x), link: undefined, s: W.s === undefined ? own(undefined) : undefined }));
  const bodies = new Map<string, string[]>(ws.map((w) => [w.name, []]));
  for (const w of ws) {
    if (!d.chance(0.6)) continue;
    if (d.chance(0.2)) { w.link = { narrow: true }; bodies.get(w.name)!.push('ref part :>> r : B;'); continue; }
    const to = d.of(['a', 'b']);
    w.link = { to };
    const way = d.upTo(7);
    if (way < 5) bodies.get(w.name)!.push([`ref part :>> r = ${to};`, `bind r = ${to};`, `ref part :>> r ::> ${to};`, `ref part :>> r :> ${to};`, `assert constraint { r == ${to} }`][way]!);
    else beside.push(way === 5 ? `bind ${w.name}.r = ${to};` : `assert constraint { ${w.name}.r == ${to} }`);
  }
  // One number is another's, or flows to it.
  const numbers = [...as.flatMap((t) => [`${t.name}.x`, `${t.name}.y`]), ...ws.flatMap((w) => [`${w.name}.p.x`, `${w.name}.p.y`])];
  let flow: Relation | undefined;
  let flowsTo: string | undefined;
  if (d.chance(0.45)) {
    const from = d.of(numbers);
    const has = (n: string): Given => {
      const [t, w] = [as.find((x) => n.startsWith(`${x.name}.`)), ws.find((x) => n.startsWith(`${x.name}.`))];
      return n.endsWith('.y') ? t?.y ?? A.y : t?.x ?? (t?.narrow ? B.x : undefined) ?? w?.px ?? A.x;
    };
    // One that has a value for good is another's only now and then: such a model mostly contradicts itself.
    const free = (n: string): boolean => has(n) === undefined || has(n)!.is === 'default' || d.chance(0.1);
    const others = numbers.filter((n) => n.slice(0, n.lastIndexOf('.')) !== from.slice(0, from.lastIndexOf('.')));
    // Each is drawn anew, so that none may be left the second time.
    const left = others.some(free) ? others.filter(free) : [];
    const to = d.of(left.length > 0 ? left : others);
    if (d.chance(0.5)) { beside.push(d.chance(0.5) ? `bind ${to} = ${from};` : `binding bind ${from} = ${to};`); facts.push(is(to, one(from))); /* Where one end has a value for good, it is the default of the other that gives way. */ given2.add((has(to)?.is ?? 'default') !== 'default' && has(from)?.is === 'default' ? from : to); }
    else { beside.push(`flow from ${from} to ${to};`); flow = is(to, one(from)); flowsTo = to; }
  }
  if (d.chance(0.3)) { const read = d.of(numbers); const s = said(read); beside.push(`assert constraint { ${s.text} }`); facts.push(...s.relations); }
  if (d.chance(0.25)) { const [p, q, n] = [d.of(numbers), d.of(numbers), small()]; if (p !== q) { beside.push(`assert constraint { ${p} <= ${q} + ${num(n)} }`); facts.push({ left: one(p), op: '<=', right: plus(one(q), lit(n)) }); } }
  // A reference of a narrower type is to one that is of it.
  const narrowed = B.x === undefined ? maybe(0.2, () => d.of(['a', 'b'])) : undefined;
  if (narrowed !== undefined) beside.push(`part desk { ref part light : B = ${narrowed}; }`);

  const asked: Asked[] = [];
  if (d.chance(0.7)) asked.push({ name: 'qw', of: 'W', read: d.of(['s', 'p.x', 'r.x', 'r.y']), op: d.of(['<=', '>='] as const), limit: small(), by: d.of(['w1', 'w2']), there: maybe(0.4, small) });
  if (d.chance(0.5)) asked.push({ name: 'qa', of: 'A', read: d.of(['x', 'y']), op: d.of(['<=', '>='] as const), limit: small(), by: d.of(['a', 'b']) });
  if (d.chance(0.3)) asked.push({ name: 'qb', of: 'A', read: d.of(['x', 'y']), op: d.of(['<=', '>='] as const), limit: small(), by: d.of(['a', 'b']) });

  const text = [
    `part def A { attribute x : Real${words(A.x, '')}; attribute y : Real${words(A.y, 'x')}; ${A.says ? `assert constraint { ${A.says.text} }` : ''} }`,
    `part def B :> A { ${B.x ? `attribute :>> x${words(B.x, '')};` : ''} ${B.says ? `assert constraint { ${B.says.text} }` : ''} }`,
    `part def W { part p : A; ref part r : A${W.r ? ` default = ${W.r}` : ''}; attribute s : Real${words(W.s, 'p.x + r.y')}; ${W.says ? `assert constraint { ${W.says.text} }` : ''} constraint ok { ${W.ok.read} ${W.ok.op} ${num(W.ok.n)} } }`,
    ...as.map((t) => `part ${t.name} : ${t.narrow ? 'B' : 'A'} { ${t.x ? `attribute :>> x${words(t.x, '')};` : ''} ${t.y ? `attribute :>> y${words(t.y, '')};` : ''} }`),
    ...ws.map((w) => `part ${w.name} : W { ${w.px ? `part :>> p { attribute :>> x${words(w.px, '')}; }` : ''} ${w.s ? `attribute :>> s${words(w.s, '')};` : ''} ${bodies.get(w.name)!.join(' ')} }`),
    ...beside,
    ...asked.map((q) => `requirement ${q.name} { subject v : ${q.of}; attribute lim : Real default = ${num(q.limit)}; require constraint { v.${q.read} ${q.op} lim } } satisfy ${q.name} by ${q.by}${q.there === undefined ? ';' : ` { attribute :>> lim = ${num(q.there)}; }`}`),
  ].join('\n');

  const at = (path: string, r: Relation): Relation => {
    const move = (s: Sum): Sum => Object.fromEntries(Object.entries(s).map(([k, n]) => [k === '' ? '' : `${path}.${k}`, n]));
    return { left: move(r.left), op: r.op, right: move(r.right) };
  };
  interface View { /** No number that is only given, and not worked out, stands. */ released: boolean; gone: ReadonlySet<string> }
  const value = (name: string, g: Given, over: Sum, v: View): Relation[] =>
    g === undefined ? [] : g.is === 'sum' ? [is(name, plus(over, lit(g.n)))] : v.released || (g.is === 'default' && v.gone.has(name)) ? [] : [is(name, lit(g.n))];
  const anA = (path: string, narrow: boolean, x: Given, y: Given, v: View): Relation[] => [
    ...value(`${path}.x`, x ?? (narrow ? B.x : undefined) ?? A.x, {}, v), ...value(`${path}.y`, y ?? A.y, one(`${path}.x`), v),
    ...[A.says, narrow ? B.says : undefined].flatMap((s) => (s?.relations ?? []).map((r) => at(path, r)))];
  const aW = (path: string, w: Omit<WThing, 'name'>, v: View): Relation[] => {
    const to = w.link === undefined ? W.r : 'to' in w.link ? w.link.to : undefined;
    return [
      ...anA(`${path}.p`, false, w.px, undefined, v),
      ...(to !== undefined ? ['x', 'y'].map((f) => is(`${path}.r.${f}`, one(`${to}.${f}`))) : anA(`${path}.r`, w.link !== undefined, undefined, undefined, v)),
      ...value(`${path}.s`, w.s ?? W.s, plus(one(`${path}.p.x`), one(`${path}.r.y`)), v), ...(W.says?.relations ?? []).map((r) => at(path, r))];
  };
  /** All that is true, before what flows has arrived and after it, with an A0 and a W0 of which nothing is said but by their types. */
  const worlds = (released: boolean): Relation[][] => (flow === undefined ? [false] : [false, true]).map((arrived) => {
    const v: View = { released, gone: arrived ? new Set([...given2, flowsTo!]) : given2 };
    return [
      ...as.flatMap((t) => anA(t.name, t.narrow, t.x, t.y, v)), ...ws.flatMap((w) => aW(w.name, w, v)), ...facts, ...(arrived ? [flow!] : []),
      ...(narrowed === undefined ? [] : (B.says?.relations ?? []).map((r) => at(narrowed, r))),
      ...anA('A0', false, undefined, undefined, v), ...aW('W0', { px: undefined, link: undefined, s: undefined }, v)];
  });
  const [stated, loose] = [worlds(false), worlds(true)];
  const settled = stated.every((w) => possible(w));

  const partOf = (name: string): string => name.split('.')[0]!;
  /** What has to do with `name`, or with the part it is of: two that nothing links are no matter of each other. */
  const joinedTo = (name: string, every: Relation[], as: (name: string) => string): Relation[] => {
    // A sum that nothing reads is what it is, whatever the rest says: it joins nothing.
    const reads = (r: Relation, k: string): boolean => k in r.left || k in r.right;
    let all = every;
    for (let left = 0; left !== all.length;) { left = all.length; all = all.filter((r) => { const k = Object.keys(r.left)[0]!; return r.op !== '==' || as(k) === as(name) || k in r.right || all.some((o) => o !== r && reads(o, k)); }); }
    const names = new Set([as(name)]);
    const of = (r: Relation): string[] => [...Object.keys(r.left), ...Object.keys(r.right)].filter((k) => k !== '').map(as);
    for (let more = true; more; ) {
      more = false;
      for (const r of all) if (of(r).some((k) => names.has(k))) for (const k of of(r)) if (!names.has(k)) { names.add(k); more = true; }
    }
    return all.filter((r) => of(r).some((k) => names.has(k)));
  };
  const holds = (w: Relation[], c: Relation): boolean => otherwise(c).every((o) => !possible([...w, o]));
  const never = (w: Relation[], c: Relation): boolean => !possible([...w, c]);
  const relation = (row: string, place: string): Relation | undefined => {
    if (row === 'W::ok') return at(place, { left: one(W.ok.read), op: W.ok.op, right: lit(W.ok.n) });
    const q = asked.find((x) => x.name === row);
    return q && at(place, { left: one(q.read), op: q.op, right: lit(place === q.by ? q.there ?? q.limit : q.limit) });
  };
  const placesOf = (type: string): string[] => (type === 'W' ? ws : as).map((t) => t.name);

  const right = (a: Answer): boolean | undefined => {
    if (a.command === 'solve') return settled;
    if (a.command === 'bounds') {
      const extra = a.asked ? asked.map((q) => relation(q.name, q.by)!) : [];
      const is = (r: ReturnType<typeof range>): boolean => { const end = a.sense === 'min' ? r?.low : r?.high; return r !== undefined && (a.word === 'unbounded' ? end === undefined : end !== undefined && end.at === a.value); };
      // That there can be no such part may be said, and so may the end of a number that has nothing to do with it. Where another part
      // cannot be, as `w` cannot that has a reference to this one, it is not judged whether this one has an end or none.
      const each = stated.map((w) => {
        const all = [...w, ...extra];
        if (a.word === 'vacuous') return !possible(joinedTo(a.measure, all, partOf)) ? true : possible(all) ? false : undefined;
        const joined = joinedTo(a.measure, all, (n) => n);
        return possible(joined) ? is(range(a.measure, joined)) : is(range(a.measure, all.filter((x) => [...Object.keys(x.left), ...Object.keys(x.right)].every((k) => k === '' || partOf(k) === partOf(a.measure))))) ? undefined : false;
      });
      return each.includes(false) ? false : each.includes(undefined) ? undefined : true;
    }
    if (!settled) return undefined;
    if (a.command === 'consistency') {
      const [here, of] = [a.withValues ? stated : loose, asked.filter((q) => a.asked.includes(q.name))];
      // Each is asked of the part it is said to be met by.
      return here.every((w) => possible([...w, ...of.map((q) => relation(q.name, q.by)!)]) === (a.word === 'consistent'));
    }
    const type = a.row === 'W::ok' ? 'W' : asked.find((q) => q.name === a.row)?.of;
    if (type === undefined) return undefined;
    const ofType = relation(a.row, `${type}0`)!;
    const its = a.place === undefined ? [ofType] : [relation(a.row, a.place)!];
    const every = a.place === undefined ? [ofType, ...placesOf(type).map((p) => relation(a.row, p)!)] : its;
    switch (a.word) {
      case 'satisfied': case 'holds-at-default': return stated.every((w) => holds(w, its[0]!));
      case 'violated': return stated.every((w) => never(w, its[0]!));
      case 'proved': case 'holds-at-values': return stated.every((w) => every.every((c) => holds(w, c)));
      case 'refuted': return stated.every((w) => every.some((c) => !holds(w, c)));
      case 'vacuous': return false;
      default: return undefined;
    }
  };
  return { text, measures: ['a.y', 'b.x', 'w1.s', 'w1.r.x', 'w2.p.x', 'w2.r.y'], right, settled };
}
