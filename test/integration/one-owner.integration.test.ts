/**
 * What is said of one thing is said of that thing, and what is asked of a type is not answered by it.
 *
 * Every answer here is worked out by hand. A model is asked by `verify`, `check` and `consistency`: a word that is wrong for one
 * design of the model is never given, and where a statement cannot be followed the answer is undecided and names it.
 */
import { describe, expect, it } from 'vitest';
import { ModelApi } from '../../src/api/sdk';
import { boundsReport, consistencyReport, obligationsReport, refinementReport, verifyModel } from '../../src/api/verification';
import { obligationsOf } from '../../src/semantics/obligations';
import { pathValuesNested } from '../../src/semantics/path-values';
import { loadModelText } from '../../src/text/load';
import { validate } from '../../src/validation/validate';

const load = async (body: string) => {
  const { model, report } = await loadModelText(`package P { private import ScalarValues::*; ${body} }`, { fileName: 'p.sysml' });
  expect((report?.diagnostics ?? []).filter((d) => d.severity === 'error')).toEqual([]);
  return model!;
};
/** The answers of `verify`: `r in P::free: refuted`. */
const asked = async (body: string): Promise<Record<string, string>> => {
  const { results } = await verifyModel(await load(body), { engine: 'auto' });
  const short = (name: string): string => name.replaceAll('P::', '').replace(/::«ConstraintUsage»/, '');
  return Object.fromEntries(results.map((r) => [short(r.clause?.qualifiedName ?? r.requirement?.qualifiedName ?? '?'), r.claim]));
};
const consistent = async (body: string, atValues = false): Promise<string[]> => (await consistencyReport(await load(body), atValues ? { withValues: true } : {})).groups.map((g) => g.outcome);
/** The answer about `name`, whole. */
const told = async (body: string, name: string) => (await verifyModel(await load(body), { engine: 'auto' })).results.find((r) => r.clause?.qualifiedName.replaceAll('P::', '') === name)!;
/** The words of `check` for each relation, and for each thing it is read in: `k: satisfied`, `R in p: violated`. */
const checked = async (body: string): Promise<Record<string, string>> => {
  const model = await load(body);
  const name = (id: string): string => model.qualifiedName(id).replaceAll('P::', '').replace(/::«ConstraintUsage»/, '');
  return Object.fromEntries(new ModelApi(model).checkConstraints().flatMap((c) => [[name(c.id), c.result], ...(c.instances ?? []).map((i) => [`${name(c.id)} in ${i.context}`, i.result])] as [string, string][]));
};

describe('a binding in one part is of that part', () => {
  // x is z + 1 in every C. Only the c of an S has x = y >= 5: there x is at least 5 and z at least 4. A C with z = 0 has x = 1.
  const C = 'part def C { attribute y : Real; attribute z : Real; attribute x : Real = z + 1.0; }';
  const DEFAULT = C.replace('Real = z', 'Real default = z');
  const IN_C = 'part def S { part c : C { bind x = y; assert constraint { y >= 5.0 } } }';
  const BESIDE_C = 'part def S { attribute t : Real; part c : C; bind c.x = t; assert constraint { t >= 5.0 } }';
  const ANY = 'requirement any { subject o : C; require constraint { o.x >= 4.0 } }';
  const HERE = 'requirement here { subject s : S; require constraint { s.c.x >= 5.0 } } requirement z { subject s : S; require constraint { s.c.z >= 4.0 } }';

  it.each([['in it', IN_C], ['beside it', BESIDE_C]])('%s: proved of the part, and not of every one of its type', async (_name, s) => {
    expect(await asked(`${C} ${s} ${ANY} ${HERE}`)).toEqual({ any: 'inconclusive', 'any in S::c': 'proved', here: 'proved', z: 'proved' });
  }, 60_000);

  it('over a default, which gives way to it there', async () => {
    const { any, here } = await asked(`${DEFAULT} ${IN_C} ${ANY} ${HERE}`);
    expect({ any, here }).toEqual({ any: 'inconclusive', here: 'proved' });
  }, 60_000);

  it('in a special: of every one of that, and of no other', async () => {
    const special = 'part def D :> C { bind x = y; assert constraint { y >= 5.0 } } requirement d { subject q : D; require constraint { q.x >= 5.0 } }';
    expect(await asked(`${C} ${special} ${ANY}`)).toEqual({ d: 'proved', any: 'inconclusive' });
  }, 60_000);

  it('one report never calls it proved, and refuted in a part', async () => {
    const free = 'part free : C { attribute :>> z = 0.0; }';
    expect(await asked(`${C} ${IN_C} ${ANY} ${free}`)).toEqual({ any: 'inconclusive', 'any in S::c': 'proved', 'any in free': 'refuted' });
    expect(await asked(`${C} ${IN_C} ${ANY} ${free} satisfy any by free;`)).toEqual({ 'any in free': 'refuted' });
  }, 60_000);

  it('a set of requirements on the type is met by all of them or not: a part that cannot is said, and with a part more there may be none of', async () => {
    const least = 'requirement low { subject o : C; require constraint { o.x <= 4.0 } }';
    expect(await consistent(`${C} ${least}`)).toEqual(['consistent']);
    expect(await consistent(`${C} ${IN_C} ${least.replace('4.0', '5.0')}`)).toEqual(['consistent']);
    expect(await consistent(`${C} ${IN_C} ${least}`)).toEqual(['inconsistent']);
    expect(await consistent(`${C} ${IN_C.replace('part c : C', 'part c : C[0..1]')} ${least}`)).toEqual(['inconclusive']);
  }, 60_000);
});

describe('what a `satisfy` says in its body is of that one', () => {
  // p has 8. R asks no more than 10, and what a body gives in its place.
  const R = 'part def V { attribute m : Real default = 5.0; } requirement def R { subject v : V; attribute lim : Real default = 10.0; require constraint { v.m <= lim } }';
  const P = 'part p : V { attribute :>> m = 8.0; }';

  it('a limit, by a number, a name of the package or a default given anew', async () => {
    const said = 'requirement a : R; requirement b : R; requirement c : R; requirement e : R; attribute base : Real = 20.0;';
    const by = 'satisfy a by p { attribute :>> lim = 3.0; } satisfy b by p { attribute :>> lim = 9.0; } satisfy c by p { attribute :>> lim = base; } satisfy e by p { attribute :>> lim default = 7.0; }';
    expect(await asked(`${R} ${said} ${P} ${by}`)).toEqual({ 'R in p (satisfy a by p)': 'refuted', 'R in p (satisfy b by p)': 'proved', 'R in p (satisfy c by p)': 'proved', 'R in p (satisfy e by p)': 'refuted' });
  }, 60_000);

  it('a number the limit is worked out of', async () => {
    const Q = 'requirement def Q { subject v : V; attribute k : Real default = 100.0; attribute lim : Real = k * 2.0; require constraint { v.m <= lim } } requirement d : Q;';
    expect(await asked(`${R} ${Q} ${P} satisfy d by p { attribute :>> k = 3.0; }`)).toEqual({ R: 'holds-at-default', 'R in p': 'proved', 'Q in p (satisfy d by p)': 'refuted' });
  }, 60_000);

  it('of one requirement and one part twice, and of one with no `by`', async () => {
    const p = 'part p : V { attribute :>> m = 8.0; satisfy s { attribute :>> lim = 7.0; } }';
    const twice = 'satisfy r by p { attribute :>> lim = 3.0; } satisfy r by p { attribute :>> lim = 9.0; }';
    expect(await asked(`${R} requirement r : R; requirement s : R; ${p} ${twice}`)).toEqual({ 'R in p (satisfy s by p)': 'refuted', 'R in p (satisfy r by p)': 'refuted', 'R in p (satisfy r by p#2)': 'proved' });
  }, 60_000);

  it('and a check of the values reads it as well', async () => {
    const model = await load(`${R} requirement r : R; ${P} satisfy r by p { attribute :>> lim = 3.0; }`);
    expect(new ModelApi(model).checkConstraints().flatMap((c) => (c.instances ?? []).map((i) => i.result))).toEqual(['violated']);
  }, 60_000);

  it('a set of requirements asks for it, whatever is designed', async () => {
    // p: no more than 3 and no less than 5. With 7 there is one, 6. The other part has the limit of all.
    const set = 'part def V { attribute m : Real default = 4.0; } requirement def R { subject v : V; attribute lim : Real default = 10.0; require constraint { v.m <= lim } } requirement r : R; requirement s { subject v : V; require constraint { v.m >= 5.0 } } part p : V; part q : V; satisfy s by p; satisfy r by q; satisfy s by q;';
    expect(await consistent(`${set} satisfy r by p { attribute :>> lim = 3.0; }`)).toEqual(['inconsistent']);
    expect(await consistent(`${set} satisfy r by p { attribute :>> lim = 7.0; }`)).toEqual(['consistent']);
  }, 60_000);
});

describe('a place that says its own is asked, or the report says that it is not', () => {
  const TANKS = 'part def Tank { attribute level : Real default = 3.0; } requirement def G { subject t : Tank; require constraint { t.level <= 4.0 } } requirement g : G; requirement whole { subject t : Tank; require g; } part z : Tank; satisfy g by z;';
  const tank = (name: string, level: number): string => `part ${name} : Tank { attribute :>> level = ${level}.0; } satisfy whole by ${name};`;

  it('one line for all the places a relation is not read in', async () => {
    const body = `${TANKS} ${tank('a', 70)} ${tank('b', 80)} ${tank('c', 2)}`;
    expect(await asked(body)).toMatchObject({ G: 'holds-at-default', 'G in a (g)': 'inconclusive' });
    expect(Object.keys(await asked(body)).filter((k) => k.startsWith('G in'))).toHaveLength(1);
    const { detail } = await told(body, 'G::«ConstraintUsage» in a (g)');
    expect(detail).toContain('P::a (g) says `P::a::level` of its own');
    expect(detail).toContain('It is undecided in 2 more places where something may be given otherwise: P::b (g), P::c (g)');
  }, 60_000);

  it('a requirement satisfied by a thing of another type', async () => {
    const other = 'part def V { attribute m : Real default = 5.0; } part def X { attribute m : Real default = 50.0; } requirement r { subject v : V; require constraint { v.m <= 10.0 } } part x : X; satisfy r by x;';
    expect(await asked(other)).toEqual({ 'r in x': 'inconclusive' });
    expect((await told(other, 'r::«ConstraintUsage» in x')).detail).toContain('`x`, which is said to satisfy it, is not declared as one');
  }, 60_000);

  it('and what a special requirement says itself is asked once', async () => {
    const own = 'part def H { attribute v : Real default = 0.0; attribute b : Boolean default = false; } requirement def A { subject s : H; attribute lim : Real = s.v * 3.0; require constraint { s.v > 4.0 } } requirement def B :> A { attribute :>> lim = -3.0; require constraint { s.b } }';
    const { results } = await verifyModel(await load(own), { engine: 'literal' });
    expect(results.filter((r) => r.expression === 's.b').map((r) => [r.clause.qualifiedName, r.claim])).toEqual([['P::B::«ConstraintUsage»', 'refuted']]);
  }, 60_000);

  it('so many places in one run, and past them one line with the number', async () => {
    const reading = pathValuesNested(await load(`${TANKS} ${[1, 2, 3, 4, 5].map((i) => tank(`p${i}`, 70 + i)).join(' ')}`));
    const places = (max?: number): string[] => obligationsOf(reading, { places: true, ...(max === undefined ? {} : { maxInstanceGoals: max }) }).filter((r) => r.role === 'obligation' && r.element.qualifiedName.includes(' in ')).map((r) => r.element.qualifiedName.replace(/.* in /, ''));
    expect(places()).toHaveLength(5);
    expect(places(2)).toEqual(['P::p1 (g)', 'P::p2 (g)', '3 more places']);
    const last = obligationsOf(reading, { maxInstanceGoals: 2, places: true }).find((r) => r.element.qualifiedName.endsWith('3 more places'))!;
    expect(last.encodable).toMatchObject({ detail: expect.stringMatching(/^3 places not asked: P::p3 \(g\), P::p4 \(g\), P::p5 \(g\)\. /) });
  }, 60_000);
});

describe('what is asked of every one of a type is asked of each part that has a value of its own', () => {
  // A Boat has 12 V where nothing gives another value, and 11 V are asked for. slow has 10.
  const BOAT = 'part def Boat { attribute v : Real default 12.0; } requirement lit { subject b : Boat; require constraint { b.v >= 11.0 } }';
  const SLOW = 'part slow : Boat { attribute :>> v = 10.0; }';
  const either = async (body: string): Promise<[Record<string, string>, number]> => {
    const model = await load(body);
    const [smt, literal] = [await verifyModel(model, { engine: 'smt' }), await verifyModel(model, { engine: 'literal' })];
    const words = (r: typeof smt): Record<string, string> => Object.fromEntries(r.results.map((x) => [x.clause.qualifiedName.replaceAll('P::', '').replace(/::«ConstraintUsage»/, ''), x.claim.replace('holds-at-values', 'proved')]));
    expect(words(literal), body).toEqual(words(smt));
    return [words(smt), smt.exitCode];
  };

  it('with no `satisfy`: the type holds at its default, and the part has a row', async () => {
    expect(await either(`${BOAT} ${SLOW}`)).toEqual([{ lit: 'holds-at-default', 'lit in slow': 'refuted' }, 1]);
    expect(await either(`${BOAT} part ok : Boat { attribute :>> v = 11.5; } part same : Boat;`)).toEqual([{ lit: 'holds-at-default', 'lit in ok': 'proved' }, 0]);
  }, 60_000);

  it('each of two that have it from one definition', async () => {
    const slow = 'part def Slow :> Boat { attribute :>> v = 10.0; } part s : Slow; part s2 : Slow; part f { part inner : Boat { attribute :>> v = 11.5; } }';
    const words = { 'lit in s': 'refuted', 'lit in s2': 'refuted', 'lit in f::inner': 'proved' };
    expect(await either(`${BOAT} ${slow}`)).toEqual([{ lit: 'holds-at-default', ...words }, 1]);
    expect(await either(`${BOAT} ${slow} satisfy lit by s; satisfy lit by s2; satisfy lit by f.inner;`)).toEqual([words, 1]);
  }, 60_000);

  it('what a requirement holds is asked of what that one is asked of', async () => {
    // Of a alone, which has 11.5. Nobody asks it of slow.
    const whole = `part def Boat { attribute v : Real default 12.0; } ${SLOW} part a : Boat { attribute :>> v = 11.5; } requirement def G { subject b : Boat; require constraint { b.v >= 11.0 } }`;
    expect(await asked(`${whole} requirement whole { subject b : Boat; requirement g : G; } satisfy whole by a;`)).toEqual({ 'G in a': 'proved', whole: 'inconclusive' });
  }, 60_000);

  it('and of none where a `satisfy` names another', async () => {
    expect(await either(`${BOAT} ${SLOW} part fast : Boat; satisfy lit by fast;`)).toEqual([{ lit: 'proved' }, 0]);
  }, 60_000);

  it('`check` says of the part what `verify` says', async () => {
    const broken = async (body: string): Promise<string[]> => validate(await load(body)).filter((d) => d.severity === 'warning').map((d) => d.message);
    expect(await broken(`${BOAT} ${SLOW}`)).toEqual(['slow::b.v = 10 misses a constraint in lit (b.v >= 11.0)']);
    expect(await checked(`${BOAT} ${SLOW}`)).toEqual({ lit: 'satisfied', 'lit in slow': 'violated' });
    expect(await broken(`${BOAT} ${SLOW} part fast : Boat; satisfy lit by fast;`)).toEqual([]);
  }, 60_000);

  it('and of what `verify` leaves undecided in a place that `check` works out no value of, one line', async () => {
    const said = async (body: string): Promise<string[]> => validate(await load(body)).filter((d) => d.ruleId === 'constraint-by-instance').map((d) => d.message);
    const G = 'requirement def G { subject t : Tank; require constraint { t.level <= 4.0 } } requirement g : G; requirement whole { subject t : Tank; require g; }';
    const TANK = 'part def Tank { attribute level : Real default 3.0; }';
    // The tank has 70, and what is asked of it takes in `t.level <= 4.0`: not a word that all is well.
    const one = await said(`${TANK} ${G} part tank : Tank { attribute :>> level = 70.0; } satisfy whole by tank;`);
    expect(one).toEqual(['P::G::«ConstraintUsage» (t.level <= 4.0) could not be read in P::tank (g): P::tank (g) says `P::tank::level` of its own, which this relation may rest on, and it is not read there']);
    const two = await said(`${TANK} ${G} part tank : Tank { attribute :>> level = 70.0; } part other : Tank { attribute :>> level = 80.0; } satisfy whole by tank; satisfy whole by other;`);
    expect(two).toHaveLength(1);
    expect(two[0]).toMatch(/The same is so in 1 more place: P::other \(g\)$/);
    expect(await said(`${TANK} ${G} part tank : Tank; satisfy whole by tank;`)).toEqual([]);
  }, 60_000);

  it('and of a definition what its requirements ask, each of its own', async () => {
    const both = `${BOAT.replace('requirement lit', 'requirement def Lit')} ${SLOW} part fast : Boat { attribute :>> v = 20.0; }`;
    // Only of fast, or of those that sail: slow is asked nothing.
    for (const named of ['part def Sail :> Boat; part it : Sail { attribute :>> v = 15.0; } requirement lit : Lit { subject b : Sail; }', 'requirement lit : Lit; satisfy lit by fast;', 'requirement whole { subject b : Boat; requirement lit : Lit; } satisfy whole by fast;'])
      expect(Object.keys(await asked(`${both} ${named}`))).not.toContain('Lit in slow');
    for (const every of ['', 'requirement lit : Lit;', 'requirement whole { subject b : Boat; requirement lit : Lit; }'])
      expect(await asked(`${both} ${every}`)).toMatchObject({ Lit: 'holds-at-default', 'Lit in slow': 'refuted', 'Lit in fast': 'proved' });
  }, 60_000);

  it('and one that another requires, of what that is asked of: of no other', async () => {
    // Of the spare tank, which has 99. Nobody asks it of the one with 5.
    const PLANT = 'part def Tank { attribute level : Real default 95.0; } part def Plant { part tank : Tank { attribute :>> level = 5.0; } part spare : Tank { attribute :>> level = 99.0; } } part p : Plant;';
    const G = 'requirement def G { subject t : Tank; require constraint { t.level >= 90.0 } } requirement g : G;';
    for (const named of ['require g { subject t = p.spare; }', 'require P::g { subject t = p.spare; }', 'requirement mine : G { subject t = p.spare; }'])
      expect(Object.values(await asked(`${PLANT} ${G.replace(' requirement g : G;', named.includes('mine :') ? '' : ' requirement g : G;')} requirement whole { subject p : Plant; ${named} } satisfy whole by p;`))).not.toContain('refuted');
  }, 60_000);

  it('but of none that is said not to satisfy it, which no check reads', async () => {
    const said = `${BOAT} ${SLOW} part tired : Boat { attribute :>> v = 9.0; } assert not satisfy lit by slow;`;
    const rows = await asked(said);
    expect(Object.keys(rows)).not.toContain('lit in slow');
    expect(rows).toMatchObject({ 'lit in tired': 'refuted' });
  }, 60_000);

  it('so many parts in one run, and past them one line with the number', async () => {
    const model = await load(`${BOAT} ${[1, 2, 3, 4, 5].map((i) => `part s${i} : Boat { attribute :>> v = ${i}.0; }`).join(' ')}`);
    const rows = (max?: number) => obligationsReport(model, max === undefined ? {} : { maxInstanceGoals: max }).obligations.filter((r) => r.element.qualifiedName.includes(' in '));
    expect(rows()).toHaveLength(5);
    expect(rows(2).map((r) => r.element.qualifiedName.replace(/.* in /, ''))).toEqual(['P::s1', 'P::s2', '3 more places']);
    expect(rows(2).at(-1)).toMatchObject({ status: 'not-encodable', encodable: { detail: expect.stringMatching(/^3 places not asked: P::s3, P::s4, P::s5\. /) } });
  }, 60_000);

  // An E has 4 unless it says another number, and p says 3: at least 3.5 is asked, which holds at the 4 and not in p.
  const CAP = 'requirement def Cap { attribute x : Real; attribute top : Real; require constraint { x >= top } }';
  const FOUR = 'part def E { attribute b : Real default 4.0; }';
  it.each([
    ['by a requirement in the one asked', 'requirement r { subject e : E; requirement q { require constraint { e.b >= 3.5 } } }', { 'r::q': 'holds-at-default', 'r::q in r': 'holds-at-default', 'r::q in p': 'refuted' }],
    ['by the definition of the one asked', `${CAP} requirement r : Cap { subject e : E; attribute :>> x = e.b; attribute :>> top = 3.5; }`, { 'Cap in r': 'holds-at-default', 'Cap in p': 'refuted' }],
    ['by the definition of one in it', `${CAP} requirement r { subject e : E; requirement q : Cap { attribute :>> x = e.b; attribute :>> top = 3.5; } }`, { 'Cap in r::q': 'holds-at-default', 'Cap in r': 'holds-at-default', 'Cap in p': 'refuted' }],
  ])('%s: the type at its default, and the part by its number', async (_name, r, words) => {
    expect(await asked(`${FOUR} part p : E { attribute :>> b = 3.0; } ${r}`)).toMatchObject(words);
    // Where no part says another number it is so of every E there is.
    const same = Object.entries(await asked(`${FOUR} part p : E; ${r}`)).filter(([name]) => name in words);
    expect([...new Set(same.map(([, word]) => word))]).toEqual(['proved']);
  }, 60_000);

  it.each(['auto', 'literal'] as const)('one that a `satisfy` names is answered by what holds in its type, where it reads nothing otherwise (%s)', async (engine) => {
    // c is 2 b + 2, and 13 in every F. That p has a number of its own beside it changes nothing of that.
    const model = await load(`part def E { attribute b : Real default 1.0; attribute c : Real = 2.0 * b + 2.0; } part def F :> E { attribute :>> b = 5.5; } part p : F { attribute a : Real = 6.0; }
      requirement r { subject e : F; require constraint { e.c == 1.0 } } requirement t { subject e : F; require constraint { e.c == 13.0 } } satisfy r by p; satisfy t by p;`);
    const { results, exitCode } = await verifyModel(model, { engine });
    expect(results.map((r) => [r.clause.qualifiedName.replace('::«ConstraintUsage»', ''), r.claim])).toEqual([['P::r in P::p', 'refuted'], ['P::t in P::p', engine === 'auto' ? 'proved' : 'holds-at-values']]);
    expect(exitCode).toBe(1);
  }, 60_000);

  it('a variant is asked too: it is one of its variation, and holds none of the others', async () => {
    const model = 'part def Eng { attribute pw : Real default 4.0; } variation part def Choice :> Eng { variant part small : Eng { attribute :>> pw = 2.0; } variant part big : Eng { attribute :>> pw = 6.0; } } part def Car { part eng : Choice; } part car : Car; requirement re { subject e : Eng; require constraint { e.pw >= 3.0 } }';
    // Which one a car has is open.
    expect(await asked(model)).toEqual({ re: 'holds-at-default', 're in Choice::small': 'refuted', 're in Choice::big': 'proved', 're in car::eng': 'inconclusive' });
    expect(await asked(`${model} satisfy re by Choice::big;`)).toEqual({ 're in Choice::big': 'proved' });
  }, 60_000);

  it('and by what holds of the requirement, where that has a limit of its own and the part is read by a binding around it', async () => {
    // Any Car has 1000; at most 990 are allowed. The binding gives n its number, and the car none.
    const fleet = 'part def Car { attribute dry : Real default 900.0; attribute total : Real = dry + 100.0; } part def Fleet { attribute n : Real; part lead : Car; bind n = lead.total; } part fleet : Fleet;';
    const light = 'requirement def Light { subject c : Car; attribute top : Real default 1000.0; require constraint { c.total <= top } } requirement r : Light { attribute :>> top = 990.0; }';
    expect(await asked(`${fleet} ${light} satisfy r by Fleet::lead;`)).toEqual({ 'Light in fleet::lead': 'refuted' });
    expect(await asked(`${fleet} ${light.replace('990.0', '1010.0')} satisfy r by Fleet::lead;`)).toEqual({ 'Light in fleet::lead': 'proved' });
  }, 60_000);
});

describe('a relation that reads a statement another one takes the place of is undecided, and names both', () => {
  // By hand: the first of each pair holds, and the second does not. Read with the number of the type, it was the other way round.
  const PORT = 'port def Socket { attribute v : Real default = 9.0; } part def Lamp { port in1 : Socket; } part b { part lamp : Lamp; part spare :> lamp { port :>> in1 { attribute :>> v = 24.0; } } constraint k1 { lamp.in1.v == 24.0 } constraint k2 { lamp.in1.v == 9.0 } }';
  const GIVEN = 'part def Pump { attribute flow : Real default = 1.0; } part left : Pump { attribute :>> flow = 3.0; } ref part r : Pump = (left); constraint k1 { r.flow == 3.0 } constraint k2 { r.flow == 1.0 }';
  const BOUND = 'part def W { attribute dia : Real default = 1.0; } part def S { part w : W; ref part r : W = w; } part a : S; part b : S { part :>> w { attribute :>> dia = 5.0; } } bind a.r.dia = b.r.dia; constraint k1 { a.w.dia == 5.0 } constraint k2 { a.w.dia == 1.0 }';
  const TWO = 'part def Ba { attribute v : Real default = 12.0; } part def Boat { part ba : Ba; part b1 :> ba { attribute :>> v = 10.0; } attribute z : Real; assert constraint { z == ba.v } constraint k1 { z == 10.0 } constraint k2 { z == 12.0 } }';
  const RENAMED = 'part def Q { attribute m : Real default = 1.0; } part def R :> Q { attribute n redefines m default = 2.0; } part v : R { attribute :>> Q::m = 5.0; } constraint k1 { v.n == 5.0 } constraint k2 { v.n == 2.0 }';
  const TOLD = /it is read with `\w+ = [\d.]+` of P::\w+, and `\w+ = [\d.]+` of P::[\w:]+ takes the place of that here/;

  it.each<[string, string, string, RegExp]>([
    ['a feature that has another name in the special', RENAMED, '', TOLD],
    // These the reading leaves out by itself, and says why.
    ['a port of a special', PORT, 'b::', /`lamp` in P::b is subsetted by `spare`/],
    ['two references that are bound', BOUND, '', /a binding of P gives its `dia` a value in place of the default it has/],
    ['a part that is another one as well', TWO, 'Boat::', /`ba` in P::Boat is subsetted by `b1`/],
  ])('%s', async (_name, body, at, why) => {
    const names = [`${at}k1`, `${at}k2`];
    const all = await asked(body);
    expect(names.map((n) => all[n])).toEqual(['inconclusive', 'inconclusive']);
    for (const n of names) expect((await told(body, n)).detail).toMatch(why);
    const words = await checked(body);
    expect(names.map((n) => words[n])).toEqual(['unknown', 'unknown']);
    const found = validate(await load(body)).filter((d) => d.ruleId === 'constraint-violation');
    expect(found.filter((d) => d.severity === 'warning')).toEqual([]);
    expect(found.filter((d) => d.message.startsWith('Constraint could not be evaluated')).length).toBeGreaterThanOrEqual(2);
    if (why === TOLD) expect(found.filter((d) => TOLD.test(d.message)).length).toBeGreaterThanOrEqual(2);
  }, 90_000);

  it('at the values of the model as well, with no solver', async () => {
    const { results } = await verifyModel(await load(RENAMED), { engine: 'literal' });
    expect(results.map((r) => r.claim)).toEqual(['inconclusive', 'inconclusive']);
  }, 60_000);

  it('and a reference given in brackets is what they hold', async () => {
    expect(await asked(GIVEN)).toEqual({ k1: 'proved', k2: 'refuted' });
    expect(await checked(GIVEN)).toEqual({ k1: 'satisfied', k2: 'violated' });
  }, 60_000);

  it('and a number that is given in its place is read where there is one name for it', async () => {
    const plain = GIVEN.replace('(left)', 'left');
    expect(await asked(plain)).toEqual({ k1: 'proved', k2: 'refuted' });
    expect(await checked(plain)).toEqual({ k1: 'satisfied', k2: 'violated' });
  }, 60_000);
});

describe('the end of an interface that is written two types up', () => {
  // o is at most 0 by the interface, in any E. F names it once more, and says nothing of it.
  const BASE = 'port def O { attribute v : Real; } port def I { attribute v : Real; } interface def L { end port x : O; end port y : I; assert constraint { y.v == x.v + 0.5 } } part def E { port o : O; port i : I; interface l : L connect o to i; assert constraint { i.v <= 0.5 } } part def F :> E { port :>> o; } part def G :> F { }';
  it.each(['E', 'F', 'G'])('is what is connected to it, in %s', async (type) => {
    expect(await asked(`${BASE} requirement r { subject e : ${type}; require constraint { e.o.v <= 0.0 } }`)).toEqual({ r: 'proved' });
  }, 60_000);
});

describe('`consistency` finds no design where there is none', () => {
  it('a value bound to one that is named by its type alone', async () => {
    // The level of the sink is that of a supply, 9 at most.
    const both = 'part def Supply { attribute level : Real; assert constraint { level <= 9.0 } } part def Sink { attribute level : Real; bind level = Supply::level; } part def Sys { part s : Supply; part k : Sink; }';
    expect(await consistent(`${both} requirement r { subject y : Sys; require constraint { y.k.level >= 10.0 } }`)).toEqual(['inconclusive']);
  }, 60_000);

  it('a value that is one of an enumeration of numbers', async () => {
    const sizes = 'enum def Size :> Real { enum small = 1.0; enum big = 2.0; } part def K { attribute s : Size; }';
    const ask = (what: string): Promise<string[]> => consistent(`${sizes} requirement r { subject k : K; require constraint { ${what} } }`);
    expect(await ask('k.s >= 5.0')).toEqual(['inconsistent']);
    expect(await ask('k.s >= 1.5')).toEqual(['consistent']);
    expect(await ask('k.s > 1.0 and k.s < 2.0')).toEqual(['inconsistent']);
    // The one it is given is the design's, as a number is; at the values of the model it is that one.
    const given = `${sizes} part def B { attribute s : Size = Size::big; } requirement r { subject k : B; require constraint { k.s <= 1.0 } }`;
    expect([await consistent(given), await consistent(given, true)]).toEqual([['consistent'], ['inconsistent']]);
  }, 90_000);

  it('a value a general works out and a special gives, one part down', async () => {
    // x is y + 1, and 3 in an E: y is 2.
    const e = 'part def G { attribute x : Real = y + 1.0; attribute y : Real; } part def E :> G { attribute :>> x = 3.0; } part def S { part e : E; } part def T { part s : S; }';
    const deep = 'requirement q { subject u : T; require constraint { u.s.e.y <= 2.5 } }';
    expect(await consistent(`${e} requirement r { subject u : S; require constraint { u.e.y >= 3.0 } }`, true)).toEqual(['inconsistent']);
    expect(await asked(`${e} ${deep}`)).toEqual({ q: 'proved' });
  }, 60_000);
});

describe('a flow between two values', () => {
  // u begins at 1, and is 3 once the flow has carried: what is asked of it is open, `any` too, and `source` reads no flow.
  const FLOW = 'part def A { out attribute y : Real = 3.0; } part def B { in attribute u : Real default = 1.0; } part def S { part a : A; part b : B; flow from a.y to b.u; }';
  const LOW = 'requirement low { subject s : S; require constraint { s.b.u <= 2.0 } }';
  const REST = 'requirement any { subject s : S; require constraint { s.b.u >= 0.0 } } requirement source { subject s : S; require constraint { s.a.y >= 2.0 } }';
  const NAMED = '`flow from P::S::a::y to P::S::b::u` carries a value here';

  it('leaves open what is asked of the number it changes, and names the flow; the source keeps its word', async () => {
    expect(await asked(`${FLOW} ${LOW} ${REST}`)).toEqual({ low: 'inconclusive', any: 'inconclusive', source: 'proved' });
    expect((await told(`${FLOW} ${LOW}`, 'low::«ConstraintUsage»')).detail).toContain(NAMED);
    expect(await checked(`${FLOW} ${LOW} ${REST}`)).toMatchObject({ low: 'unknown', any: 'unknown', source: 'satisfied' });
    expect(validate(await load(`${FLOW} ${LOW}`)).filter((d) => d.ruleId === 'constraint-violation' && d.message.includes(NAMED))).toHaveLength(1);
  }, 60_000);

  it('names the flow that reaches what is asked, and no other', async () => {
    const other = 'part def T { part a : A; part b : B; flow from a.y to b.u; }';
    const { detail } = await told(`${FLOW} ${other} ${LOW}`, 'low::«ConstraintUsage»');
    expect(detail).toContain(NAMED);
    expect(detail).not.toContain('P::T');
  }, 60_000);

  it('one between two values that are stated and not the same takes no answer it has nothing to do with', async () => {
    // As an equality 3 = 1: no such T at all. The source of S, and what u is at least, are what they are.
    const odd = 'part def C { out attribute p : Real = 3.0; } part def D { in attribute q : Real = 1.0; } part def T { part c : C; part d : D; flow from c.p to d.q; } requirement odd { subject t : T; require constraint { t.d.q <= 2.0 } }';
    expect(await asked(`${FLOW} ${odd} ${LOW} ${REST}`)).toEqual({ odd: 'inconclusive', low: 'inconclusive', any: 'inconclusive', source: 'proved' });
    expect((await consistencyReport(await load(`${FLOW} ${odd} ${REST}`), { withValues: true })).groups.map((g) => g.outcome).sort()).toEqual(['inconclusive', 'inconclusive']);
  }, 60_000);

  it('a set of requirements that holds only before it has carried', async () => {
    // y is at least 2.5 and u at most 2.
    const set = `${LOW} requirement most { subject s : S; require constraint { s.a.y >= 2.5 } }`;
    expect(await consistent(`${FLOW} ${set}`)).toEqual(['inconclusive']);
    expect((await consistencyReport(await load(`${FLOW} ${set}`))).groups[0]!.detail).toContain(NAMED);
    expect(await consistent(`${FLOW} ${REST}`)).toEqual(['consistent']);
  }, 60_000);

  it('one written in a type is an equality in each part of the type', async () => {
    // y is what is asked, and x what it is given to: with x = y the same is met and the same is not. It was undecided: a binding of what a
    // type hands on is not read in its parts.
    const C = 'part def C { attribute y : Real; attribute x : Real; flow from y to x; } part def S { part c : C; part d : C; assert constraint { c.y == d.y } }';
    const top = 'requirement top { subject s : S; require constraint { s.c.y >= 3.0 } } satisfy top by S;';
    const both = 'requirement p1 { subject c : C; require constraint { c.y > 2.0 } } requirement p2 { subject c : C; require constraint { c.y <= 2.0 } } satisfy p1 by S::c; satisfy p2 by S::d;';
    for (const atValues of [false, true]) {
      expect(await consistent(`${C} ${top}`, atValues)).toEqual(['consistent']);
      expect(await consistent(`${C} ${both}`, atValues)).toEqual(['inconsistent']);
    }
  }, 60_000);

  it('a `default` it is given to is replaced, and contradicts nothing', async () => {
    // At the default no x is 2 or more; once y has come it may be. Released there is one before and after.
    const C = 'part def C { attribute y : Real; attribute x : Real default = 1.0; flow from y to x; } part c : C;';
    const high = 'requirement high { subject o : C; require constraint { o.x >= 2.0 } }';
    const low = 'requirement low { subject o : C; require constraint { o.x <= 2.0 } }';
    expect(await consistent(`${C} ${high}`, true)).toEqual(['inconclusive']);
    expect(await consistent(`${C} ${high}`)).toEqual(['consistent']);
    expect((await asked(`${C} ${low}`)).low).toBe('inconclusive');
  }, 60_000);

  // r is w: what comes to its x comes to that of w, 5 in place of 2.
  it.each([
    ['in the type', 'flow from g to r.x;', 'part s : S;'],
    ['in the part', '', 'part s : S { flow from g to r.x; }'],
    ['beside it', '', 'part s : S; flow from s.g to s.r.x;'],
    ['in another part', '', 'part s : S; part t : S { flow from g to s.r.x; }'],
    ['through another reference', '', 'part s : S; part t : S { ref part o : S = s; flow from g to o.w.x; }'],
  ])('one that is given to what a reference names, %s', async (_name, inType, parts) => {
    const S = `item def W { attribute x : Real default = 2.0; } part def S { attribute g : Real = 5.0; item w : W; ref item r : W = w; ${inType} }`;
    expect(await asked(`${S} ${parts} constraint low { s.w.x <= 3.0 } constraint high { s.w.x >= 4.0 } constraint any { s.w.x >= 1.0 }`)).toMatchObject({ low: 'inconclusive', high: 'inconclusive' });
  }, 60_000);

  // u is 1 until something has come; what comes is not known, or is known by an equation, or in s alone. The c is given nothing.
  it.each([
    ['no value', 'attribute y : Real;', ''],
    ['a value that rests on another', 'attribute z : Real; attribute y : Real = z + 1.0;', ''],
    ['an asserted equation', 'attribute y : Real; assert constraint { y == 3.0 }', ''],
    ['a default', 'attribute y : Real default = 3.0;', ''],
    ['a value in one part alone', 'attribute y : Real;', 'part :>> a { attribute :>> y = 3.0; }'],
  ])('from a source with %s: the default of what it is given to says nothing any more', async (_name, y, inS) => {
    const parts = `part def A { ${y} } part def B { attribute u : Real default = 1.0; } part def S { part a : A; part b : B; part c : B; flow from a.y to b.u; } part s : S { ${inS} }`;
    const of = (name: string, says: string): string => `requirement ${name} { subject x : S; require constraint { ${says} } }`;
    const text = `${parts} ${of('low', 'x.b.u <= 2.0')} ${of('other', 'x.c.u <= 2.0')} requirement own { require constraint { s.b.u <= 2.0 } }`;
    expect(await asked(text)).toMatchObject({ low: 'inconclusive', other: 'proved', own: 'inconclusive' });
    expect(await checked(text)).toMatchObject({ low: 'unknown', other: 'satisfied', own: 'unknown' });
    const between = async (measure: string): Promise<unknown[]> => (await boundsReport(await load(text), { measure, sense: 'both' })).bounds.map((b) => (b.outcome === 'inconclusive' ? b.detail.includes(NAMED) : b.value));
    expect(await between('P::s.b.u')).toEqual([true, true]);
    expect(await between('P::s.c.u')).toEqual([1, 1]);
  }, 60_000);

  it('`bounds` gives none that is another one with it, and those it leaves as they are', async () => {
    const between = async (text: string, measure: string): Promise<unknown[]> => (await boundsReport(await load(text), { measure, sense: 'both' })).bounds.map((b) => (b.outcome === 'inconclusive' ? b.detail.includes(NAMED) : b.value));
    expect(await between(`${FLOW} part s : S;`, 'P::s.b.u')).toEqual([true, true]);
    expect(await between(`${FLOW} part s : S;`, 'P::s.a.y')).toEqual([3, 3]);
    expect(await between(`${FLOW} part b : B;`, 'P::b.u')).toEqual([1, 1]);
    // As an equality 5 = 7 in T: that says nothing of S.
    const odd = 'part def C { attribute p : Real = 5.0; } part def D { attribute q : Real = 7.0; } part def T { part c : C; part d : D; flow from c.p to d.q; }';
    expect(await between(`${FLOW} ${odd} part s : S;`, 'P::s.a.y')).toEqual([3, 3]);
  }, 60_000);

  it('`refine` says that it takes one as an equality', async () => {
    const parts = 'part def Src { out attribute v : Real; } part def Load { in attribute v : Real; } part def Sys { part s : Src; part l : Load; flow from s.v to l.v; }';
    const said = 'requirement top { subject y : Sys; require constraint { y.l.v <= 5.0 } } requirement src { subject x : Src; require constraint { x.v <= 4.0 } } satisfy top by Sys; satisfy src by Sys::s;';
    const { groups } = await refinementReport(await load(`${parts} ${said}`));
    expect(JSON.stringify(groups)).toContain('1 item flow(s), taken as equalities');
  }, 60_000);
});

describe('a constraint that is named, and two parts that are said to be equal, are not taken for nothing', () => {
  // No tank has a level of 60: `levelOk` is said to hold by its name. None of the plants has 60 in its pump: it is the cooling, 4 at most.
  const tank = (how: string): string => `part def Tank { attribute level : Real; attribute c : Real; constraint levelOk { level <= 4.0 } ${how} } requirement q { subject t : Tank; require constraint { t.level >= 60.0 } }`;
  const NAMED = [
    ['in a value', 'attribute ok : Boolean = levelOk; assert constraint { ok }'],
    ['in a binding', 'attribute ok : Boolean; bind ok = levelOk; assert constraint { ok }'],
    ['in an assertion', 'constraint cOk { c <= 5.0 } assert constraint { levelOk and cOk }'],
  ] as const;

  it.each(NAMED)('%s', async (_name, how) => {
    expect(await consistent(tank(how))).toEqual(['inconclusive']);
    const { results } = await verifyModel(await load(tank(how)), { engine: 'smt', free: ['P::Tank::level'] });
    expect(results.find((r) => r.clause.qualifiedName.startsWith('P::q'))!.claim).toBe('inconclusive');
  }, 60_000);

  it('two parts said to be equal in a requirement', async () => {
    const plant = 'part def Pump { attribute flow : Real; } part def Plant { part pump : Pump; part cooling : Pump; assert constraint { cooling.flow <= 4.0 } }';
    const said = 'requirement r { subject p : Plant; require constraint { p.pump == p.cooling } } requirement r2 { subject p : Plant; require constraint { p.pump.flow >= 60.0 } }';
    expect(await consistent(`${plant} ${said}`)).toEqual(['inconclusive']);
  }, 60_000);

  it('and what they are not about keeps its answer', async () => {
    const other = tank('attribute ok : Boolean = levelOk;').replace('t.level >= 60.0', 't.c >= 60.0');
    expect(await consistent(other)).toEqual(['consistent']);
  }, 60_000);
});

describe('a requirement that another one requires of something else', () => {
  it('is not said to hold at the values of the model, which are read of any one of the type', async () => {
    // The tank of the plant has 70, and `whole` asks 4 at most of it. That a Tank with the default 3 meets this is no answer.
    const plant = (level: string, of: string): string => `part def Tank { attribute level : Real default 3.0; } part def Plant { part tank : Tank; } requirement def G { subject t : Tank; require constraint { t.level <= 4.0 } }
      requirement g : G; requirement whole { subject p : ${of === 'p' ? 'Tank' : 'Plant'}; require g { subject t = ${of}; } } part plant : Plant { part :>> tank { attribute :>> level = ${level}; } }`;
    expect(await consistent(`${plant('70.0', 'p.tank')} satisfy whole by plant;`, true)).not.toContain('consistent');
    expect(await consistent(`${plant('70.0', 'p.tank')} satisfy whole by plant;`)).toContain('consistent');
    expect(await consistent(`${plant('2.0', 'p')} part own : Tank; satisfy whole by own;`, true)).toContain('consistent');
  }, 60_000);
});

describe('two types that refer to each other', () => {
  it('are read to where the one is met again, and no further', async () => {
    const both = `part def A { attribute x : Real; ref part b : B; ref part c : B; bind x = b.w; }
      part def B { attribute w : Real; ref part a : A; ref part d : A; bind w = a.x; bind w = d.x; } part a1 : A; constraint e { a1.x <= 5.0 }`;
    expect(obligationsOf(pathValuesNested(await load(both))).length).toBeLessThan(100);
    expect(await asked(both)).toEqual({ e: 'inconclusive' });
  }, 60_000);
});

describe('a file with no package', () => {
  it('has what it says read as in one', async () => {
    // By hand: r is left, whose flow is 3.0.
    const { model } = await loadModelText(`private import ScalarValues::*; part def Pump { attribute flow : Real default 1.0; } part left : Pump { attribute :>> flow = 3.0; }
      ref part r : Pump = (left); constraint k1 { r.flow == 3.0 } constraint k2 { r.flow == 1.0 }`, { fileName: 'p.sysml' });
    const { results } = await verifyModel(model!, { engine: 'auto' });
    const words = Object.fromEntries(results.map((r) => [r.clause.qualifiedName, r.claim]));
    expect(['proved', 'inconclusive']).toContain(words.k1);
    expect(['refuted', 'inconclusive']).toContain(words.k2);
  }, 60_000);
});
