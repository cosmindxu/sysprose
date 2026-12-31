/**
 * What a relation of a type is worth where the value it was judged at is a default that something of that type gives another
 * value: it holds AT that default, and the place with the other value has a row of its own. Each answer worked out by hand:
 * a Boat has 12 V, `slow : Boat` 10 V, and what is asked is at least 9 V.
 */
import { describe, expect, it } from 'vitest';
import { attachEvidence, evidenceStatus } from '../../src/api/evidence';
import { boundsReport, verifyModel, type VerifyReport } from '../../src/api/verification';
import { loadModelText } from '../../src/text/load';

const load = async (body: string) => {
  const { model, report } = await loadModelText(`package P { private import ScalarValues::*; ${body} }`);
  expect(report.ok, body).toBe(true);
  return model!;
};
const DEFAULT = 'holds-at-default';
const told = (r: VerifyReport): string[] =>
  r.results.map((x) => `${x.clause.qualifiedName.replace(/^P::/, '').replace(/::«ConstraintUsage»/, '').replace(' in P::', ' in ')} ${x.claim}${(x.atDefault ?? []).map((a) => ` ${a.feature.replace('P::', '')}=${a.value} not ${a.otherwise.map((o) => `${o.place.replace('P::', '')}=${o.value}${o.asked ? '' : '?'}`).join(',')}`).join(';')}`);
/** What both engines say; the literal one has `holds-at-values` for `proved`. */
async function both(body: string): Promise<string[]> {
  const model = await load(body);
  const smt = told(await verifyModel(model, { engine: 'smt' }));
  expect(told(await verifyModel(model, { engine: 'literal' })), body).toEqual(smt.map((s) => s.replace(' proved', ' holds-at-values')));
  return smt;
}

const BOAT = 'part def Boat { attribute v : Real default 12.0; constraint lit { v >= 9.0 } }';
const SLOW = 'part slow : Boat { attribute :>> v = 10.0; }';
const ASKED = 'part def Boat { attribute v : Real default 12.0; attribute k : Real = 3.0; } requirement lit { subject b : Boat; require constraint { b.v >= 9.0 } }';

describe('a default that another place gives another value', () => {
  const AT = [`Boat::lit ${DEFAULT} Boat::v=12.0 not slow=10.0`, 'Boat::lit in slow proved'];
  it.each([
    ['in a part', `${BOAT} ${SLOW}`, AT],
    ['in a special of the type, and once for what takes it from there', `${BOAT} part def Slow :> Boat { attribute :>> v = 10.0; } part s : Slow;`, [`Boat::lit ${DEFAULT} Boat::v=12.0 not Slow=10.0`, 'Boat::lit in Slow proved']],
    ['a default given another default, and that one another value', `${BOAT} part def Slow :> Boat { attribute :>> v default 10.0; } part s : Slow; part t : Slow { attribute :>> v = 9.5; }`,
      [`Boat::lit ${DEFAULT} Boat::v=12.0 not Slow=10.0,t=9.5`, `Boat::lit in Slow ${DEFAULT} Slow::v=10.0 not t=9.5`, 'Boat::lit in t proved']],
    ['of a general', `part def Base { attribute v : Real default 12.0; } part def Boat :> Base { constraint lit { v >= 9.0 } } ${SLOW}`, [`Boat::lit ${DEFAULT} Base::v=12.0 not slow=10.0`, AT[1]]],
    ['of a part in it', 'part def Cell { attribute v : Real default 12.0; } part def Boat { part c : Cell; constraint lit { c.v >= 9.0 } } part slow : Boat { part :>> c { attribute :>> v = 10.0; } }', [`Boat::lit ${DEFAULT} Cell::v=12.0 not slow=10.0`, AT[1]]],
    ['of a part in it, by its type', 'part def Cell { attribute v : Real default 12.0; } part def Weak :> Cell { attribute :>> v = 10.0; } part def Boat { part c : Cell; constraint lit { c.v >= 9.0 } } part slow : Boat { part :>> c : Weak; }', [`Boat::lit ${DEFAULT} Cell::v=12.0 not slow=10.0`, AT[1]]],
    ['read through a value computed from it', 'part def Boat { attribute v : Real default 12.0; attribute w : Real = v * 2.0; constraint lit { w >= 9.0 } } part slow : Boat { attribute :>> v = 10.0; }', AT],
    ['through a reference', `part def Boat { attribute v : Real default 12.0; } ${SLOW} part def Fleet { ref part b : Boat; constraint lit { b.v >= 9.0 } } part f : Fleet { ref part :>> b = slow; }`, [`Fleet::lit ${DEFAULT} Boat::v=12.0 not f=10.0`, 'Fleet::lit in f proved']],
    ['by a binding', `${BOAT} part slow : Boat; part src { attribute w : Real = 10.0; } bind slow.v = src.w;`, [`Boat::lit ${DEFAULT} Boat::v=12.0 not slow=null`, AT[1]]],
  ])('%s', async (_name, body, expected) => {
    expect(await both(body)).toEqual(expected);
  }, 60_000);

  it.each([
    ['nothing gives it another value', `${BOAT} part slow : Boat;`],
    ['the other value is the same one', `${BOAT} part slow : Boat { attribute :>> v = 12.0; }`],
    ['the other value is the same one in another unit', 'part def Boat { attribute v : Real default 1000.0 [SI::g]; constraint lit { v >= 0.5 [SI::kg] } } part slow : Boat { attribute :>> v = 1.0 [SI::kg]; }'],
    ['the value is no default', `${BOAT.replace('default', '=')} part slow : Boat;`],
    ['the other value is of something that is no Boat', 'part def Base { attribute v : Real default 12.0; } part def Boat :> Base { constraint lit { v >= 9.0 } } part slow : Base { attribute :>> v = 10.0; } part b : Boat;'],
  ])('it keeps its word where %s', async (_name, body) => {
    expect(await both(body)).toEqual(['Boat::lit proved']);
  }, 60_000);

  it('a proof that does not rest on the default stays one', async () => {
    const model = await load(`part def Boat { attribute v : Real default 12.0; attribute k : Real = 3.0; constraint lit { v * 0.0 + k >= 2.0 } } ${SLOW}`);
    expect(told(await verifyModel(model, { engine: 'smt' }))[0]).toBe('Boat::lit proved');
  }, 60_000);

  it('a requirement holds at the default of its subject\'s type, unless a `satisfy` names a part that has it', async () => {
    // With no `satisfy` it is asked of every Boat, so of the one with another value as well; what a `satisfy` names is asked alone.
    expect(await both(`${ASKED} ${SLOW}`)).toEqual([`lit ${DEFAULT} Boat::v=12.0 not slow=10.0`, 'lit in slow proved']);
    expect(await both(`${ASKED} ${SLOW} satisfy lit by slow;`)).toEqual(['lit in slow proved']);
    expect(await both(`${ASKED} ${SLOW} part fast : Boat; satisfy lit by fast;`)).toEqual(['lit proved']);
    expect(await both(`${ASKED} ${SLOW} part fast : Boat; satisfy lit by fast; satisfy lit by slow;`)).toEqual(['lit proved', 'lit in slow proved']);
    expect(await both(`${ASKED} ${SLOW} satisfy lit by Boat;`)).toEqual([`lit ${DEFAULT} Boat::v=12.0 not slow=10.0`, 'lit in slow proved']);
    // One that reads a certain part, by its subject or by name, is about that part.
    expect(await both(`${ASKED.replace('b : Boat', 'b = fast')} ${SLOW} part fast : Boat;`)).toEqual(['lit proved']);
    expect(await both(`${ASKED.replace('b.v', 'fast.v')} ${SLOW} part fast : Boat;`)).toEqual(['lit proved']);
    // And one that reads another value of the same type does not rest on this one.
    expect(await both(`${ASKED.replace('b.v >= 9.0', 'b.k >= 2.0')} ${SLOW}`)).toEqual(['lit proved']);
  }, 120_000);

  it('so does one written in a type, or with a number of its own that another says anew, or read in a part of a type', async () => {
    expect(await both('part def T { attribute m : Real = 4.0; } part t : T; requirement def L { subject s : T; attribute max : Real default 5.0; require constraint { s.m <= max } } requirement l2 : L { attribute :>> max = 7.0; } satisfy l2 by t;'))
      .toEqual(['L in l2 proved']);
    const sys = await load('part def Boat { attribute b : Real; } part def Sys { attribute k : Real default 12.0; part b : Boat; assert constraint { b.b >= k } requirement r { subject s : Boat = b; require constraint { s.b >= 12.0 } } } part s : Sys { attribute :>> k = 5.0; }');
    expect(told(await verifyModel(sys, { engine: 'smt' }))).toEqual([`Sys::r ${DEFAULT} Sys::k=12.0 not s=5.0`, 'Sys::r in s inconclusive']);
    const inPart = await load('part def P1 { attribute load : Real default 1.0; constraint c { load <= 10.0 } } part def Q { attribute L : Real default 1.0; part p : P1; bind p.load = L; } part q : Q { attribute :>> L = 50.0; }');
    expect((await verifyModel(inPart, { engine: 'smt' })).results.map((r) => r.claim)).toEqual([DEFAULT, DEFAULT, 'refuted']);
  }, 60_000);

  it('of two parts of one type, a requirement about the changed one alone', async () => {
    const two = 'part def Ba { attribute v : Real default 12.0; attribute w : Real = v * 2.0; } part def Boat { part b1 : Ba; part b2 : Ba; attribute sum : Real = b1.v + 1.0; } part left : Boat { part :>> b1 { attribute :>> v = 10.0; } }';
    const asks = (what: string): string => `${two} requirement r { subject b : Boat; require constraint { ${what} } }`;
    for (const what of ['b.b2.v >= 9.0', 'b.b2.w >= 9.0']) {
      expect(await both(asks(what)), what).toEqual(['r proved']);
      expect(await both(`${asks(what)} satisfy r by left;`), what).toEqual(['r proved']);
    }
    const AT = `r ${DEFAULT} Ba::v=12.0 not left=10.0`;
    for (const what of ['b.b1.v >= 9.0', 'b.b1.w >= 9.0', 'b.sum >= 9.0', 'b.b2.v + b.b1.v >= 9.0']) {
      // Asked of every Boat it is asked of left too, and of left alone where that is said to satisfy it.
      expect(await both(asks(what)), what).toEqual([AT, 'r in left proved']);
      expect(await both(`${asks(what)} satisfy r by left;`), what).toEqual(['r in left proved']);
    }
    const bound = `${two.replace('part left : Boat { part :>> b1 { attribute :>> v = 10.0; } }', 'part left : Boat; part src { attribute w : Real = 10.0; } bind left.b1.v = src.w;')}`;
    expect((await both(`${bound} requirement r { subject b : Boat; require constraint { b.b1.v >= 9.0 } }`))[0]).toContain(DEFAULT);
  }, 180_000);

  it('names for each default the parts where a binding gives that one another value, and calls none unasked that has a row', async () => {
    const P1 = 'part def P1 { attribute load : Real default 1.0; attribute lim : Real default 10.0; constraint c { load <= lim } }';
    const Q = (l: string): string => `part def Q { attribute L : Real default ${l}; part p : P1; bind p.load = L; } part q : Q { attribute :>> L = 4.0; }`;
    const R = 'part def R { attribute M : Real default 10.0; part p : P1; bind p.lim = M; } part r : R { attribute :>> M = 6.0; }';
    const first = async (body: string): Promise<string> => told(await verifyModel(await load(body), { engine: 'smt' }))[0]!;
    expect(await first(`${P1} ${Q('1.0')} ${R}`)).toBe(`P1::c ${DEFAULT} P1::load=1.0 not q::p=null; P1::lim=10.0 not r::p=null`);
    // The p of Q has 5, and that of q 4, by q's own L.
    expect(await first(`${P1} ${Q('5.0')} part z : P1 { attribute :>> lim = 8.0; }`)).toBe(`P1::c ${DEFAULT} P1::load=1.0 not Q::p=null,q::p=null; P1::lim=10.0 not z=8.0`);
  }, 60_000);

  it('names no variation, but its variants', async () => {
    const body = `${BOAT} variation part def Kind :> Boat { variant part slow : Boat { attribute :>> v = 10.0; } variant part fine : Boat; } part def Fleet { part one : Kind; } part fleet : Fleet;`;
    expect(told(await verifyModel(await load(body), { engine: 'smt' }))[0]).toBe(`Boat::lit ${DEFAULT} Boat::v=12.0 not Kind::slow=10.0`);
  }, 60_000);

  it('of two parts of one type, the relation about the changed one alone', async () => {
    const two = 'part def Ba { attribute v : Real default 12.0; } part def Boat { part b1 : Ba; part b2 : Ba; constraint one { b1.v >= 9.0 } constraint two { b2.v >= 9.0 } }';
    const first = 'part left : Boat { part :>> b1 { attribute :>> v = 10.0; } }';
    expect(await both(`${two} ${first}`)).toEqual([`Boat::one ${DEFAULT} Ba::v=12.0 not left=10.0`, 'Boat::one in left proved', 'Boat::two proved']);
    expect(await both(`${two} ${first} part right : Boat { part :>> b2 { attribute :>> v = 11.0; } }`)).toEqual([
      `Boat::one ${DEFAULT} Ba::v=12.0 not left=10.0`, 'Boat::one in left proved', `Boat::two ${DEFAULT} Ba::v=12.0 not right=11.0`, 'Boat::two in right proved',
    ]);
  }, 60_000);

  it('the place that breaks it says so in its own row, and the exit code is 1', async () => {
    const model = await load(`${ASKED.replace('9.0', '11.0')} ${SLOW}`);
    for (const engine of ['smt', 'literal'] as const) {
      const r = await verifyModel(model, { engine });
      expect(told(r)).toEqual([`lit ${DEFAULT} Boat::v=12.0 not slow=10.0`, 'lit in slow refuted']);
      expect([r.exitCode, r.discharged, r.violated]).toEqual([1, 1, 1]);
      expect(r.results.map((x) => [x.answer, x.by])).toEqual([['yes', 'default'], ['no', engine === 'smt' ? 'proof' : 'calculation']]);
      expect(r.results[0]!.detail).toContain('holds at the default P::Boat::v = 12.0, where P::slow has 10.0; ');
    }
    expect((await verifyModel(model, { engine: 'smt' })).results[0]!.detail).not.toContain('not asked');
    // The definition is no part, and has no row: it is said not to have been asked.
    const alone = await verifyModel(await load(`${ASKED.replace('9.0', '11.0')} part def Slow :> Boat { attribute :>> v = 10.0; }`), { engine: 'smt' });
    expect(told(alone)).toEqual([`lit ${DEFAULT} Boat::v=12.0 not Slow=10.0?`]);
    expect(alone.results[0]!.detail).toContain('it is not asked of P::Slow here');
  }, 60_000);

  it('a constraint that is false only at the default of an abstract definition is false of nothing, as `check` says', async () => {
    const BASE = 'abstract part def Base { attribute v : Real default 0.0; constraint pos { v >= 1.0 } } part def A :> Base { attribute :>> v = 5.0; }';
    for (const engine of ['smt', 'literal'] as const) {
      const every = await verifyModel(await load(BASE), { engine });
      expect([every.exitCode, every.results.map((r) => r.claim)], engine).toEqual([2, ['inconclusive', engine === 'smt' ? 'proved' : 'holds-at-values']]);
      expect(every.results[0]!.detail).toContain('which is abstract');
      // One that keeps the default breaks it, and so does a definition that is not abstract.
      for (const broken of [`${BASE} part def B :> Base;`, BASE.replace('abstract ', '')]) {
        expect((await verifyModel(await load(broken), { engine })).results[0], broken).toMatchObject({ claim: 'refuted', answer: 'no' });
      }
    }
  }, 60_000);

  it('the record says it, stays current, and writes no `pass`; the case passes by it', async () => {
    const model = await load(`${ASKED} ${SLOW} verification def V { subject b : Boat; objective { verify lit; } }`);
    const report = await verifyModel(model, { engine: 'smt' });
    expect(report.cases.cases.map((c) => [c.verdict, c.answer, c.by])).toEqual([['pass', 'yes', 'default']]);
    const [record] = report.records;
    expect(record).toMatchObject({ claim: DEFAULT, verdict: 'inconclusive', atDefault: [{ feature: 'P::Boat::v', value: '12.0', otherwise: [{ place: 'P::slow', value: '10.0', asked: true }] }] });
    const { attached, skipped } = attachEvidence(model, report.records);
    expect([attached, skipped]).toEqual([2, []]);
    expect(evidenceStatus(model).rows.map((r) => [r.qualifiedName, r.status, r.claim, r.answer, r.by])).toEqual([['P::lit', 'current', DEFAULT, 'yes', 'record']]);
  }, 60_000);
});

describe('that what a requirement assumes never holds, said of a type at a default', () => {
  // Every Boat has load 20 by default, r assumes at least 50 and asks w <= 5.
  const R = 'requirement r { subject b : Boat; assume constraint { b.load >= 50.0 } require constraint { b.w <= 5.0 } }';
  const BOATS = (w: string, load = 'default = 20.0'): string => `part def Boat { attribute load : Real ${load}; attribute w : Real${w}; } ${R}`;
  /** Of all, and of each one asked for itself, where that has another word. */
  it.each([
    ['a part has another number and breaks it', `${BOATS(' default = 1.0')} part b2 : Boat { attribute :>> load = 90.0; attribute :>> w = 9.0; }`, ['r inconclusive', 'r in b2 refuted']],
    ['a part has another number and meets it', `${BOATS(' default = 1.0')} part b2 : Boat { attribute :>> load = 90.0; }`, ['r inconclusive', 'r in b2 proved']],
    ['a special has another number', `${BOATS(' default = 1.0')} part def Big :> Boat { attribute :>> load = 90.0; attribute :>> w = 9.0; }`, ['r inconclusive']],
    ['a part has another number and nothing says its w', `${BOATS('')} part b2 : Boat { attribute :>> load = 90.0; }`, ['r inconclusive']],
    ['a binding gives another number', `${BOATS('')} attribute big : Real = 90.0; part b2 : Boat; bind b2.load = big;`, ['r inconclusive']],
    ['what is assumed is worked out from the default', `${BOATS(' default = 1.0').replace('b.load >= 50.0', 'b.twice >= 100.0').replace('attribute w', 'attribute twice : Real = load * 2.0; attribute w')} part b2 : Boat { attribute :>> load = 90.0; attribute :>> w = 9.0; }`, ['r inconclusive', 'r in b2 refuted']],
  ])('is not told where %s', async (_name, body, expected) => {
    expect(await both(body)).toEqual(expected);
  }, 60_000);

  it.each([
    ['nothing gives it another number', `${BOATS(' default = 1.0')} part b2 : Boat;`, ['r vacuous']],
    ['the one with another number does not meet it either', `${BOATS(' default = 1.0')} part b2 : Boat { attribute :>> load = 30.0; }`, ['r vacuous', 'r in b2 vacuous']],
    ['another number is of what is asked, not of what is assumed', `${BOATS(' default = 1.0', '= 20.0')} part b2 : Boat { attribute :>> w = 9.0; }`, ['r vacuous', 'r in b2 vacuous']],
    ['a `satisfy` names one that has the default', `${BOATS(' default = 1.0')} part b2 : Boat { attribute :>> load = 90.0; attribute :>> w = 9.0; } part b3 : Boat; satisfy r by b3;`, ['r vacuous']],
  ])('is told where %s', async (_name, body, expected) => {
    expect(await both(body)).toEqual(expected);
  }, 60_000);

  it('is proved where no number at all meets it', async () => {
    const none = await load(`${BOATS(' default = 1.0').replace('b.load >= 50.0', 'b.load >= 50.0 and b.load <= 40.0')} part def Big :> Boat { attribute :>> load = 90.0; attribute :>> w = 9.0; }`);
    expect(told(await verifyModel(none, { engine: 'smt' }))).toEqual(['r vacuous']);
    // At the values each has to be asked, and a special is not.
    expect(told(await verifyModel(none, { engine: 'literal' }))).toEqual(['r inconclusive']);
  }, 60_000);

  it('names the number, and who has another', async () => {
    const { results } = await verifyModel(await load(`${BOATS('')} part b2 : Boat { attribute :>> load = 90.0; }`), { engine: 'smt' });
    expect(results[0]!.detail).toContain('what it assumes is false at the default P::Boat::load = 20.0, where P::b2 has 90.0, so whether it holds of each of them is not told');
  }, 60_000);
});

describe('every way something of a type gives a default another value', () => {
  // A C has y = 0. In each form one C has 5, and what is asked of every C is at most 1: that is so at the default, and is no proof.
  const C = 'part def C { attribute y : Real default = 0.0; constraint own { y <= 1.0 } } requirement low { subject o : C; require constraint { o.y <= 1.0 } }';
  type Way = (path: string, from: string) => string;
  const redefined: Way = (path) => {
    const steps = path.split('.');
    return `${steps.slice(0, -1).map((x) => `part :>> ${x} { `).join('')}attribute :>> ${steps.at(-1)} = 5.0;${' }'.repeat(steps.length - 1)}`;
  };
  const WAYS: [string, Way][] = [
    ['a value', redefined],
    ['a binding', (path, from) => `bind ${path} = ${from};`],
    ['an asserted equation', (path, from) => `assert constraint { ${path} == ${from} }`],
    ['a flow', (path, from) => `flow from ${from} to ${path};`],
  ];
  const T = 'attribute t : Real = 5.0;';
  const S0 = 'part def S0 { part c : C; ref part r : C = c; }';
  const DEEP = 'requirement deep { subject x : S0; require constraint { x.c.y <= 1.0 } }';
  const FORMS: [string, (say: Way) => string][] = [
    ['in the part', (say) => `part c : C { ${T} ${say('y', 't')} }`],
    ['in what it is a part of', (say) => `part def S { ${T} part c : C; ${say('c.y', 't')} } part s : S;`],
    ['in a special of that', (say) => `${S0} ${DEEP} part def S :> S0 { ${T} ${say('c.y', 't')} } part s : S;`],
    ['in one that nothing is of', (say) => `${S0} ${DEEP} part def S :> S0 { ${T} ${say('c.y', 't')} }`],
    ['in a part of that', (say) => `${S0} ${DEEP} part s : S0 { ${T} ${say('c.y', 't')} }`],
    ['from further out', (say) => `${S0} ${DEEP} part def S { ${T} part s0 : S0; ${say('s0.c.y', 't')} } part s : S;`],
    ['through a reference', (say) => `part def S { ${T} part c : C; ref part r : C = c; ${say('r.y', 't')} } part s : S;`],
    ['through a reference that subsets', (say) => `part def S { ${T} part c : C; ref part r : C ::> c; ${say('r.y', 't')} } part s : S;`],
    ['through a reference, in a special', (say) => `${S0} ${DEEP} part def S :> S0 { ${T} ${say('r.y', 't')} } part s : S;`],
    ['through a reference, in a part', (say) => `${S0} ${DEEP} part s : S0 { ${T} ${say('r.y', 't')} }`],
    ['through a reference to what stands beside', (say) => `part c : C; part def S { ${T} ref part r : C = c; ${say('r.y', 't')} } part s : S;`],
    ['in a type between', (say) => `part def D :> C { ${T} ${say('y', 't')} } part c : D;`],
  ];
  it.each(FORMS)('%s', async (_name, form) => {
    for (const [way, say] of WAYS) {
      const model = await load(`${C} ${form(say)}`);
      for (const engine of ['smt', 'literal'] as const) {
        const { results } = await verifyModel(model, { engine });
        const of = Object.fromEntries(results.filter((r) => !r.clause.qualifiedName.includes(' in ')).map((r) => [r.clause.qualifiedName.replace(/^P::/, '').replace('::«ConstraintUsage»', ''), r.claim]));
        // An asserted equation takes no default's place ({@link ../../src/semantics/defining-equation}): the model contradicts itself.
        // And a flow through a reference is not followed.
        const open = way === 'an asserted equation' || (way === 'a flow' && Object.values(of).includes('inconclusive'));
        expect(Object.values(of).every((word) => word === (open ? 'inconclusive' : DEFAULT) || (way === 'an asserted equation' && engine === 'literal' && word === DEFAULT)), `${way}, ${engine}: ${JSON.stringify(of)}`).toBe(true);
      }
    }
  }, 120_000);

  it('and names where', async () => {
    const at = async (body: string, name: string): Promise<string> => (await verifyModel(await load(`${C} ${body}`), { engine: 'smt' })).results.find((r) => r.clause.qualifiedName.startsWith(`P::${name}`))!.detail;
    expect(await at(`${S0} ${DEEP} part def S { ${T} part s0 : S0; bind s0.c.y = t; }`, 'deep')).toContain('holds at the default P::C::y = 0.0, where P::S::s0 has one given by a binding, an asserted equation or a path');
    expect(await at(`${S0} ${DEEP} part def S { ${T} part s0 : S0; flow from t to s0.c.y; }`, 'deep')).toContain('where P::S::s0 has one given by a binding, a flow, an asserted equation or a path');
    // The wheel of the cart is 3, by its other name.
    const cart = 'part def Wheel { attribute dia : Real default 1.0; } part def Cart { part w : Wheel; ref part r : Wheel = w; } part cart : Cart { bind r.dia = big; attribute big : Real = 3.0; } requirement small { subject s : Cart; require constraint { s.w.dia <= 2.0 } }';
    expect(await at(cart, 'small')).toContain('holds at the default P::Wheel::dia = 1.0, where P::cart has');
  }, 60_000);

  it('and no other: what is given to another part takes nothing from what is asked of this one', async () => {
    const two = 'part def S { part c1 : C; part c2 : C; } requirement one { subject x : S; require constraint { x.c1.y <= 1.0 } }';
    for (const say of [`bind c2.y = t;`, 'flow from t to c2.y;', redefined('c2.y', 't')]) {
      const claims = async (body: string): Promise<(string | undefined)[]> => (await verifyModel(await load(`${C} ${two} ${body}`), { engine: 'smt' })).results.filter((r) => r.clause.qualifiedName === 'P::one::«ConstraintUsage»').map((r) => r.claim);
      expect(await claims(`part def S1 :> S { ${T} ${say} } part s : S1;`), say).toEqual(['proved']);
      expect(await claims(`part def S1 { ${T} part s : S { ${T} ${say} } }`), say).toEqual(['proved']);
    }
  }, 120_000);
});

describe('a default by which a condition chooses what a reference is', () => {
  // r is two, 9 V, at an amp of 1; with one over 2 it is the lamp of 7 V.
  const SHIP = `part def L { attribute v : Real default 1.0; } part def Ship { attribute g : Real default 5.0; attribute amp : Real default 1.0;
    part lamp : L { attribute :>> v = 7.0; } part two : L { attribute :>> v = 9.0; } ref part r : L = if amp > 2.0 ? lamp else two; }`;
  const OF_EVERY = 'requirement every { subject b : Ship; require constraint { b.r.v >= 8.0 } }';

  it.each([
    ['that nothing gives another value', '', ['every proved']],
    ['that a special gives another', 'part def Big :> Ship { attribute :>> amp = 3.0; }', [`every ${DEFAULT} Ship::amp=1.0 not Big=3.0?`]],
    ['that a part gives another', 'part big : Ship { attribute :>> amp = 3.0; }', [`every ${DEFAULT} Ship::amp=1.0 not big=3.0`, 'every in big refuted']],
    ['beside one that is not read for it', 'part big : Ship { attribute :>> g = 3.0; }', ['every proved']],
  ])('%s', async (_name, more, expected) => {
    expect(await both(`${SHIP} ${more} ${OF_EVERY}`)).toEqual(expected);
  }, 60_000);

  it.each([
    ['in a part', 'part b : Ship { flow from g to amp; }', 'inconclusive'],
    ['from elsewhere', 'part b : Ship; part sea { attribute w : Real = 4.0; flow from w to b.amp; }', 'inconclusive'],
    ['to another value', 'part b : Ship; part sea { attribute w : Real = 4.0; flow from w to b.g; }', 'proved'],
  ])('and one that a flow gives another value once it has carried, %s', async (_name, parts, word) => {
    const body = `${SHIP} ${parts} constraint one { b.r.v >= 8.0 }`;
    const { results } = await verifyModel(await load(body), { engine: 'smt' });
    expect(results.find((r) => r.clause.qualifiedName === 'P::one')!.claim).toBe(word);
    const { bounds } = await boundsReport(await load(body), { measure: 'b.r.v', sense: 'both' });
    expect(bounds.map((b) => b.value ?? b.outcome)).toEqual(word === 'proved' ? [9, 9] : [word, word]);
  }, 60_000);
});

describe('a relation of two things of one type that have one default', () => {
  // To the solver both are the one number of the text, so `a.v == b.v` looked true of every model, and was "proved" beside "refuted" in c.
  const PAIR = 'part def B { attribute v : Real default 7.0; } part def C { part a : B; part b : B; ref part r : B = a;';
  const PORTS = 'port def E { attribute v : Real default 7.0; } interface def C { end x : E; end y : E; constraint e { x.v == y.v } }';
  const SUM = PORTS.replace('constraint', 'attribute both : Real = x.v + y.v; constraint');
  const JOINED = 'part s { port p : E { attribute :>> v = 3.5; } port q : E;';

  it.each([
    ['in a part', `${PAIR} constraint e { a.v == b.v } } part c : C { part :>> a { attribute :>> v = 3.5; } }`, [`C::e ${DEFAULT} B::v=7.0 not c=3.5`, 'C::e in c refuted']],
    ['in a special', `${PAIR} constraint e { a.v == b.v } } part def D :> C { part :>> b { attribute :>> v = 3.5; } } part d : D;`, [`C::e ${DEFAULT} B::v=7.0 not D=3.5`, 'C::e in D refuted']],
    ['with a number between them', `${PAIR} constraint e { a.v <= b.v + 1.0 } } part c : C { part :>> b { attribute :>> v = 3.5; } }`, [`C::e ${DEFAULT} B::v=7.0 not c=3.5`, 'C::e in c refuted']],
    ['by a requirement', `${PAIR} } requirement e { subject s : C; require constraint { s.a.v == s.b.v } } part c : C { part :>> a { attribute :>> v = 3.5; } }`, [`e ${DEFAULT} B::v=7.0 not c=3.5`, 'e in c refuted']],
    ['of the ends of an interface', `${PORTS} ${JOINED} interface i : C { end x ::> p; end y ::> q; } }`, [`C::e ${DEFAULT} E::v=7.0 not s::i=3.5`, 'C::e in s::i refuted']],
    ['of the ends of one that is joined in short', `${PORTS} ${JOINED} interface i : C connect q to p; }`, [`C::e ${DEFAULT} E::v=7.0 not s::i=3.5`, 'C::e in s::i refuted']],
    ['beside a value worked out from both', `${SUM} ${JOINED} interface i : C connect p to q; }`, [`C::e ${DEFAULT} E::v=7.0 not s::i=3.5`, 'C::e in s::i refuted']],
    ['where the other one is asserted to be in limits', `${PAIR} assert constraint { a.v <= 10.0 } constraint e { b.v <= 10.0 } } part c : C { part :>> b { attribute :>> v = 12.0; } }`, [`C::e ${DEFAULT} B::v=7.0 not c=12.0`, 'C::e in c refuted']],
    ['or assumed to be', `${PAIR} } requirement e { subject s : C; assume constraint { s.a.v <= 8.0 } require constraint { s.b.v <= 8.0 } } part c : C { part :>> b { attribute :>> v = 12.0; } }`, [`e ${DEFAULT} B::v=7.0 not c=12.0`, 'e in c refuted']],
    ['through what is worked out from both', `${PAIR} attribute both : Real = a.v + b.v; constraint e { both == 2.0 * a.v } } part c : C { part :>> b { attribute :>> v = 12.0; } }`, [`C::e ${DEFAULT} B::v=7.0 not c=12.0`, 'C::e in c refuted']],
    ['and what is asserted is of the one asked', `${PAIR} assert constraint { b.v <= 13.0 } constraint e { b.v <= 14.0 } } part c : C { part :>> b { attribute :>> v = 12.0; } }`, ['C::e proved']],
    ['and nothing gives another value', `${PAIR} constraint e { a.v == b.v } } part c : C;`, ['C::e proved']],
    ['and one of them alone is read', `${PAIR} constraint e { a.v >= a.v } } part c : C { part :>> a { attribute :>> v = 3.5; } }`, ['C::e proved']],
    ['and the two names are of one thing', `${PAIR} constraint e { r.v == a.v } } part c : C { part :>> a { attribute :>> v = 3.5; } }`, ['C::e proved']],
  ])('%s', async (_name, body, expected) => {
    // The literal engine proves nothing, so a default given otherwise is one for it whatever the relation is.
    const said = expected.length > 1 ? await both(body) : told(await verifyModel(await load(body), { engine: 'smt' }));
    expect(said.filter((row) => !/ in \S+ proved$/.test(row))).toEqual(expected);
  }, 60_000);

  it('is true of every model only where it is whatever the two are', async () => {
    const flagged = async (relation: string): Promise<boolean[]> =>
      (await verifyModel(await load(`${PAIR} constraint e { ${relation} } } part c : C;`), { engine: 'smt' })).results.map((r) => r.tautology);
    expect(await flagged('a.v == b.v')).toEqual([false]);
    expect(await flagged('a.v >= b.v or a.v < b.v')).toEqual([true]);
    expect(await flagged('a.v == a.v')).toEqual([true]);
  }, 60_000);
});

describe('a default that a special has under another name', () => {
  const ENDS = 'port def E { attribute m : Real default 7.0; } interface def I { end one : E; end two : E; constraint c { two.m >= 5.0 } }';
  const JOINED = 'part s { port p : E; port q : E { attribute :>> m = 3.5; } interface i : J connect p to q; }';
  const PART = 'part def B { attribute v : Real default 7.0; } part def C { part a : B; constraint c { a.v >= 5.0 } }';

  it.each([
    // The ends of J are those of I, one by one, whether that is written or not (KerML, checkFeatureEndRedefinition).
    ['the ends of an interface', `${ENDS} interface def J :> I { end onex : E; end twox : E; } ${JOINED}`, [`I::c ${DEFAULT} E::m=7.0 not s::i=3.5`, 'I::c in s::i refuted']],
    ['ends that say which they are', `${ENDS} interface def J :> I { end onex : E :>> one; end twox : E :>> two; } ${JOINED}`, [`I::c ${DEFAULT} E::m=7.0 not s::i=3.5`, 'I::c in s::i refuted']],
    ['that nothing gives another value', `${ENDS} interface def J :> I { end onex : E; end twox : E; } part s { port p : E; port q : E; interface i : J connect p to q; }`, ['I::c proved']],
    ['a part', `${PART} part d : C { part z :>> a { attribute :>> v = 3.5; } }`, [`C::c ${DEFAULT} B::v=7.0 not d=3.5`, 'C::c in d refuted']],
    ['a part that is another one', `${PART} part big : B { attribute :>> v = 3.5; } part d : C { ref part z :>> a = big; }`, [`C::c ${DEFAULT} B::v=7.0 not d=3.5`, 'C::c in d refuted']],
    ['a part that a binding gives it to', `${PART} part d : C { part z :>> a; attribute t : Real = 3.5; bind z.v = t; }`, [`C::c ${DEFAULT} B::v=7.0 not d=null`, 'C::c in d refuted']],
  ])('%s', async (_name, body, expected) => {
    expect((await both(body)).filter((row) => !/ in \S+ proved$/.test(row))).toEqual(expected);
  }, 60_000);
});
