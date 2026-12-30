/**
 * Models with requirements that are asked of this part and that, drawn from a seed, and what each of them comes to there: of which part
 * a requirement is asked, with which limits, and with what the body of a `satisfy` adds. ./linear decides each exactly.
 *
 * Written from the standard alone. `satisfy r by p { … }` is a requirement of its own that has what r says and what its body says, with p
 * for its subject (SysML v2 7.21.4); a requirement with no `satisfy` is asked of everything of its subject's type. A limit is what it is
 * given last: in the body, in the requirement, in its definition (KerML 7.3.4.5). What requires holds where what is assumed does (7.21.2).
 * A part in a definition is one in each part of that definition, with the values given there (7.6.3); a reference is what it is given or
 * refers to (7.6.4). A default stands until another value is given; what is asserted holds of each of a type.
 *
 * Nothing in this folder may import from `src/`: what is held to the tool must not be worked out by the tool.
 */
import { Draw } from './draw';
import { mayHold, not, rangeOf, type Claim, type End, type Op, type Relation, type Sum } from './linear';

/** One clause of a requirement as it is asked of one part. */
export interface AskedClause {
  requirement: string;
  /** The definition that writes the clause, where one does. */
  writer: string;
  /** The part, `w::a`. */
  place: string;
  clause: string;
  /** What is assumed can never hold; else, whether the clause always does where that holds, and whether it may not. */
  is: 'vacuous' | 'holds' | 'fails' | 'may fail';
  /** Asked of what one of the type would be that says nothing itself: what a row about any one of the type says, beside the parts there are. */
  isAny?: true;
}
export interface AskedModel {
  text: string;
  asked: readonly AskedClause[];
  /** Can these requirements hold together, with the numbers released or at them; `only`: asked of the parts of that type alone, or of what there is, and of no D where no part is one? */
  together(requirements: readonly string[], withValues: boolean, only?: Kind | 'there'): boolean;
  /**
   * Where the value of a part lies with all requirements, at the values and with these released; `none` where there can be none. Of the
   * thing alone that has the part, and of that with those a relation of the package ties to it: which of these cannot be says nothing of
   * the others.
   */
  ends: readonly { measure: string; at: readonly Ends[]; released: readonly Ends[] }[];
}
export type Ends = { low?: End; high?: End } | 'none';

/** `W`: of a whole, over a part in it or one it refers to. */
export type Kind = 'C' | 'D' | 'W';
type Name = 'y' | 'z';
interface Number_ { n: number; isDefault: boolean }
type Values = Partial<Record<Name, Number_>>;
/** `y + z <= 4.0`, or `y <= lim`; `isByOwn`: read as `m`, which the requirement has for it; `on`: of this part of the subject, `s.a.y`. */
interface Said { of: readonly Name[]; op: Op; k: number | 'lim'; isByOwn?: true; on?: 'a' | 'b' | 'u' }
interface Body { lim?: number; assumes: Said[]; requires: Said[] }
interface Satisfied { by: string; isIn?: 'W'; body?: Body }
interface Demand { name: string; definition?: string; type: Kind; standard?: number; lim?: number; isFixed?: true; assumes: Said[]; requires: Said[]; satisfied: Satisfied[] }
interface Place { path: string; type: 'C' | 'D'; values: Values }

const OPS: readonly Op[] = ['<=', '>='];
const real = (n: number): string => (n < 0 ? `(${n.toFixed(1)})` : n.toFixed(1));
const textOf = ({ of, op, k, isByOwn, on }: Said, before: string): string => `${isByOwn ? 'm' : of.map((n) => `${before}${on === undefined ? '' : `${on}.`}${n}`).join(' + ')} ${op} ${k === 'lim' ? 'lim' : real(k)}`;
const givenText = (values: Values): string => Object.entries(values).map(([n, v]) => `attribute :>> ${n} ${v.isDefault ? 'default ' : ''}= ${real(v.n)};`).join(' ');

export function drawAsked(seed: number): AskedModel | undefined {
  const d = new Draw(seed);
  const number = (): number => d.upTo(19) / 2;
  const saidOf = (lim = false): Said => ({ of: d.chance(0.2) ? ['y', 'z'] : [d.chance(0.75) ? 'y' : 'z'], op: d.of(OPS), k: lim ? 'lim' : number() });
  const given = (p: number, isDefault: () => boolean): Values => { const out: Values = {}; for (const n of ['y', 'z'] as const) if (d.chance(p)) out[n] = { n: number(), isDefault: isDefault() }; return out; };

  /* What there is. */
  const ofC = given(0.6, () => true);
  const inC: Said[] = d.chance(0.3) ? [saidOf()] : [];
  const ofD = given(0.3, () => true);
  const inD: Said[] = d.chance(0.3) ? [saidOf()] : [];
  const kind = (): 'C' | 'D' => (d.chance(0.3) ? 'D' : 'C');
  const parts = { a: { type: kind(), values: given(0.3, () => true) }, b: { type: kind(), values: given(0.3, () => true) } };
  const inW: string[] = [];
  const linksInW: ((path: string) => Relation)[] = [];
  if (d.chance(0.3)) {
    const [x, y, k, op] = [d.of(['y', 'z'] as const), d.of(['y', 'z'] as const), number(), d.of(OPS)];
    inW.push(`assert constraint { a.${x} ${op} b.${y} + ${real(k)} }`);
    linksInW.push((w) => ({ left: { [`${w}::a.${x}`]: 1 }, op, right: { [`${w}::b.${y}`]: 1, '': k } }));
  }
  const ref = d.of(['= a', '::> a', ':> a']);
  inW.push(`ref part r : ${parts.a.type} ${ref};`);
  const places: Place[] = [];
  const tops: string[] = [];
  const over = (...all: Values[]): Values => Object.assign({}, ...all) as Values;
  const typed = (type: 'C' | 'D', ...more: Values[]): Values => over(ofC, type === 'D' ? ofD : {}, ...more);
  for (const name of ['p', 'p2'].slice(0, 1 + d.upTo(2))) {
    const [type, values] = [kind(), given(0.5, () => d.chance(0.2))];
    tops.push(`part ${name} : ${type} { ${givenText(values)} }`);
    places.push({ path: name, type, values: typed(type, values) });
  }
  // A reference to a part beside it, which one of them may give otherwise.
  const linked = d.chance(0.4) ? places[0]!.path : undefined;
  if (linked !== undefined) inW.push(`ref part u : C ${d.of(['', 'default '])}= ${linked};`);
  const isGivenAnew = linked !== undefined && inW.at(-1)!.includes('default');
  const refersTo = new Map<string, string>([['W', linked ?? '']]);
  for (const name of ['w', 'w2'].slice(0, 1 + d.upTo(2))) {
    const has: string[] = [];
    const other = isGivenAnew && places[1] !== undefined && !places[1].path.includes('::') && d.chance(0.5) ? places[1].path : undefined;
    if (other !== undefined) has.push(`ref part :>> u = ${other};`);
    refersTo.set(name, other ?? linked ?? '');
    for (const part of ['a', 'b'] as const) {
      const values = given(0.4, () => false);
      if (Object.keys(values).length > 0) has.push(`part :>> ${part} { ${givenText(values)} }`);
      places.push({ path: `${name}::${part}`, type: parts[part].type, values: typed(parts[part].type, parts[part].values, values) });
    }
    tops.push(`part ${name} : W { ${has.join(' ')} }`);
  }
  const across: Relation[] = [];
  for (let i = d.upTo(3); i > 0; i--) {
    const [one, two] = [d.of(places), d.of(places)];
    if (one === two) continue;
    const path = (p: Place): string => p.path.replace('::', '.');
    const [open, other] = [(['y', 'z'] as const).find((n) => one.values[n] === undefined), d.of(['y', 'z'] as const)];
    // What two parts are bound by is one value; the first of them states none.
    if (open !== undefined && !one.path.includes('::') && d.chance(0.5)) {
      tops.push(`bind ${path(one)}.${open} = ${path(two)}.${other};`);
      across.push({ left: { [`${one.path}.${open}`]: 1 }, op: '==', right: { [`${two.path}.${other}`]: 1 } });
      continue;
    }
    const [x, y, k, op] = [d.of(['y', 'z'] as const), d.of(['y', 'z'] as const), number(), d.of(OPS)];
    tops.push(`assert constraint { ${path(one)}.${x} ${op} ${path(two)}.${y} + ${real(k)} }`);
    across.push({ left: { [`${one.path}.${x}`]: 1 }, op, right: { [`${two.path}.${y}`]: 1, '': k } });
  }

  /* What is asked. */
  const wholes = places.filter((p) => p.path.endsWith('::a')).map((p) => p.path.split('::')[0]!);
  const single = places.filter((p) => !p.path.includes('::')).map((p) => p.path);
  const demands: Demand[] = [];
  const texts: string[] = [];
  for (let i = 1 + d.upTo(3); i > 0; i--) {
    const name = `q${i}`;
    const type: Kind = d.chance(0.25) ? 'W' : d.chance(0.2) ? 'D' : 'C';
    // Of a whole it is asked over one of its parts.
    const said = (lim = false): Said => ({ ...saidOf(lim), ...(type === 'W' ? { on: d.of(linked === undefined ? (['a', 'b'] as const) : (['a', 'b', 'u', 'u'] as const)) } : {}) });
    const hasLimit = d.chance(0.6);
    const isOf = d.chance(0.6);
    const demand: Demand = { name, type, assumes: d.chance(0.2) ? [said()] : [], requires: [said(hasLimit)], satisfied: [] };
    if (d.chance(0.2)) demand.requires.push(said());
    if (hasLimit) demand.standard = number();
    // A number of the subject under a name of the requirement's own, in each way it can be said.
    const own = type !== 'W' && d.chance(0.35) ? d.of(['y', 'z'] as const) : undefined;
    const byOwn = (x: Said): Said => (own !== undefined && x.of.length === 1 && x.of[0] === own ? { ...x, isByOwn: true } : x);
    if (own !== undefined) { demand.requires[0] = byOwn({ ...demand.requires[0]!, of: [own] }); demand.assumes = demand.assumes.map(byOwn); }
    const ofOwn = own === undefined ? [] : [d.of([`attribute m : Real = s.${own};`, `attribute m : Real; bind m = s.${own};`, `attribute m : Real; assert constraint { m == s.${own} }`])];
    if (isOf) demand.definition = `R${i}`;
    if (isOf && hasLimit && d.chance(0.5)) { demand.lim = number(); if (d.chance(0.4)) demand.isFixed = true; }
    const all = [`subject s : ${type};`, ...(hasLimit ? [`attribute lim : Real default = ${real(demand.standard!)};`] : []), ...ofOwn,
      ...demand.assumes.map((x) => `assume constraint { ${textOf(x, 's.')} }`), ...demand.requires.map((x) => `require constraint { ${textOf(x, 's.')} }`)].join(' ');
    // What is given with `=` is so of each that has it, and no `satisfy` of it says otherwise (KerML 7.4.11).
    const limited = (n: number, isDefault = false): string => `${d.of(['attribute ', ''])}:>> lim ${isDefault ? 'default ' : ''}= ${real(n)};`;
    texts.push(isOf ? `requirement def R${i} { ${all} } requirement ${name} : R${i} ${demand.lim === undefined ? ';' : `{ ${limited(demand.lim, !demand.isFixed)} }`}` : `requirement ${name} { ${all} }`);
    const by = type === 'W' ? wholes : [...single, ...wholes.flatMap((w) => [`${w}.a`, `${w}.b`, `${w}.r`]), 'W::a', 'W::b', 'in a', 'in r'];
    const typeOf = (x: string): 'C' | 'D' => places.find((p) => p.path === x)?.type ?? (x.endsWith('b') ? parts.b.type : parts.a.type);
    for (let n = d.upTo(3); n > 0; n--) {
      const x = d.of(by);
      if ((type === 'D' && typeOf(x) !== 'D') || demand.satisfied.some((s) => s.by === x)) continue;
      const body: Body | undefined = d.chance(0.5) ? { assumes: d.chance(0.3) ? [said()] : [], requires: d.chance(0.4) ? [byOwn(said())] : [], ...(hasLimit && !demand.isFixed && d.chance(0.6) ? { lim: number() } : {}) } : undefined;
      const inside = body === undefined ? '' : [...(body.lim === undefined ? [] : [limited(body.lim)]), ...body.assumes.map((s) => `assume constraint { ${textOf(s, 's.')} }`), ...body.requires.map((s) => `require constraint { ${textOf(s, 's.')} }`)].join(' ');
      const isIn = x.startsWith('in ');
      const written = `satisfy ${name} by ${isIn ? x.slice(3) : x}${inside === '' ? ';' : ` { ${inside} }`}`;
      if (isIn) inW.push(written); else texts.push(written);
      demand.satisfied.push({ by: x, ...(isIn ? { isIn: 'W' as const } : {}), ...(inside === '' ? {} : { body: body! }) });
    }
    demands.push(demand);
  }

  /* What holds. */
  const onOf = (s: Said, place: string): string => (s.on === undefined ? place : s.on === 'u' ? refersTo.get(place)! : `${place}::${s.on}`);
  const relation = (s: Said, place: string, lim: number | undefined): Relation => ({ left: Object.fromEntries(s.of.map((n) => [`${onOf(s, place)}.${n}`, 1])), op: s.op, right: { '': s.k === 'lim' ? lim! : s.k } });
  // One that says nothing itself is asked as well: what holds of every C holds of that one.
  const any: Place[] = (['C', 'D'] as const).map((type) => ({ path: type, type, values: typed(type) }));
  const there = [...places];
  places.push(...any, ...(['a', 'b'] as const).map((x) => ({ path: `W::${x}`, type: parts[x].type, values: typed(parts[x].type, parts[x].values) })));
  const facts: Relation[] = [...across, ...[...wholes, 'W'].flatMap((w) => linksInW.map((l) => l(w))), ...places.flatMap((p) => [...inC, ...(p.type === 'D' ? inD : [])].map((s) => relation(s, p.path, undefined)))];
  const values: Relation[] = places.flatMap((p) => Object.entries(p.values).map(([n, v]): Relation => ({ left: { [`${p.path}.${n}`]: 1 } as Sum, op: '==', right: { '': v.n } })));
  const stated: Claim = { all: [...facts, ...values] };
  if (!mayHold(stated)) return undefined;

  /** Who a requirement is asked of, and with which body. */
  const askedOf = (q: Demand): { place: string; body?: Body }[] => {
    if (q.satisfied.length === 0 && q.type === 'W') return [...wholes, 'W'].map((place) => ({ place }));
    if (q.satisfied.length === 0) return [...there.filter((p) => q.type === 'C' || p.type === 'D').map((p) => ({ place: p.path })), { place: q.type }];
    return q.satisfied.flatMap(({ by, body }) => {
      const part = by.replace(/^in |^W::/, '').replace(/^r$/, 'a').replace(/\.r$/, '.a').replace('.', '::');
      return (/^(?:in |W::)/.test(by) ? wholes.map((w) => `${w}::${part}`) : [part]).map((place) => ({ place, ...(body === undefined ? {} : { body }) }));
    });
  };
  const asked: AskedClause[] = [];
  const claims = new Map<string, { place: string; claim: Claim; reads: string[] }[]>();
  for (const q of demands) {
    // What is asked of every C is asked of a D too, if there is one.
    const ofSpecial = q.satisfied.length === 0 && q.type === 'C' ? [{ place: 'D', isOfSet: true, body: undefined }] : [];
    for (const { place, body, ...more } of [...askedOf(q), ...ofSpecial]) {
      const lim = body?.lim ?? q.lim ?? q.standard;
      const assumed: Claim = { all: [...q.assumes, ...(body?.assumes ?? [])].map((s) => relation(s, place, lim)) };
      const clauses = [...q.requires.map((s) => ({ s, writer: q.definition ?? q.name })), ...(body?.requires ?? []).map((s) => ({ s, writer: q.name }))];
      for (const { s, writer } of clauses) {
        if ('isOfSet' in more) continue;
        const it = relation(s, place, lim);
        const [canApply, canFail, canHold] = [mayHold({ all: [stated, assumed] }), mayHold({ all: [stated, assumed, not(it)] }), mayHold({ all: [stated, assumed, it] })];
        asked.push({ requirement: q.name, writer, place, clause: textOf(s, 's.'), is: !canApply ? 'vacuous' : !canFail ? 'holds' : canHold ? 'may fail' : 'fails', ...(place === 'C' || place === 'D' || place === 'W' ? { isAny: true } : {}) });
      }
      claims.set(q.name, [...(claims.get(q.name) ?? []), { place, claim: { any: [not(assumed), { all: clauses.map(({ s }) => relation(s, place, lim)) }] }, reads: q.type === 'W' ? [...q.assumes, ...q.requires, ...(body?.assumes ?? []), ...(body?.requires ?? [])].map((s) => onOf(s, place).split('::')[0]!) : [] }]);
    }
  }
  const kindOf = (path: string): Kind => (path === 'W' || wholes.includes(path) ? 'W' : places.find((p) => p.path === path)!.type);
  const topOf = (name: string): string => name.split(/::|\./)[0]!;
  const topsIn = (r: Relation): string[] => [...Object.keys(r.left), ...Object.keys(r.right)].filter((n) => n !== '').map(topOf);
  const ends = there.filter(() => d.chance(0.5)).map((p) => {
    const measure = `${p.path}.${d.of(['y', 'z'])}`;
    // What any one W would be asked is asked of none there is: a part can be without it, also where W refers to that part.
    const claimed = [...claims.values()].flat().filter((c) => c.place !== 'W');
    // A whole that is asked something of this part through a reference is one of those it is asked with.
    const alone = new Set([topOf(p.path), ...claimed.filter((c) => c.reads.includes(topOf(p.path))).map((c) => topOf(c.place))]);
    const tied = new Set(alone);
    // And without the part a whole refers to there is no such whole.
    for (let n = 0; n < tied.size; ) { n = tied.size; for (const w of wholes) if (tied.has(w) && refersTo.get(w) !== '') tied.add(topOf(refersTo.get(w)!)); for (const c of claimed) if (c.reads.some((t) => tied.has(t)) || tied.has(topOf(c.place))) for (const t of [c.place, ...c.reads]) tied.add(topOf(t)); for (const r of across) if (topsIn(r).some((t) => tied.has(t))) for (const t of topsIn(r)) tied.add(t); }
    // What a whole is asked of its other parts, by a requirement that does not read this one, may be left out: this part can be without that whole.
    const isAbout = (c: (typeof claimed)[number]): boolean => topOf(c.place) === topOf(p.path) || c.reads.includes(topOf(p.path));
    const where = (base: readonly Relation[], of: ReadonlySet<string>, counts: typeof isAbout = () => true): Ends =>
      rangeOf(measure, { all: [...base.filter((r) => topsIn(r).every((t) => of.has(t))), ...claimed.filter((c) => of.has(topOf(c.place)) && counts(c)).map((c) => c.claim)] }) ?? 'none';
    const readings = (base: readonly Relation[]): Ends[] => [where(base, tied), where(base, alone), where(base, alone, isAbout)];
    return { measure: measure.replace('.', '::'), at: readings([...facts, ...values]), released: readings(facts) };
  });
  const values1 = (v: Values): string => (['y', 'z'] as const).map((n) => `attribute ${n} : Real${v[n] === undefined ? '' : ` default = ${real(v[n]!.n)}`};`).join(' ');
  const text = [
    `part def C { ${values1(ofC)} ${inC.map((s) => `assert constraint { ${textOf(s, '')} }`).join(' ')} }`,
    `part def D :> C { ${givenText(ofD)} ${inD.map((s) => `assert constraint { ${textOf(s, '')} }`).join(' ')} }`,
    `part def W { ${(['a', 'b'] as const).map((p) => `part ${p} : ${parts[p].type} { ${givenText(parts[p].values)} }`).join(' ')} ${inW.join(' ')} }`,
    ...tops, ...texts,
  ].join('\n');
  return {
    text, asked, ends,
    together: (names, withValues, only) => mayHold({ all: [withValues ? stated : { all: facts }, ...names.flatMap((n) => (claims.get(n) ?? []).filter((c) => only === undefined || (only === 'there' ? c.place !== 'D' : kindOf(c.place) === only)).map((c) => c.claim))] }),
  };
}
