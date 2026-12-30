/**
 * What a proof and a bound read of a value: one of a usage of which there is none, one joined to that of a part, one a run
 * releases, and one worked out from it.
 */
import { describe, expect, it } from 'vitest';
import { ModelApi } from '../../src/api/sdk';
import { boundsReport, consistencyReport, verifyModel } from '../../src/api/verification';
import { askApplied, commandLine, type Way } from '../support/one-reading';
import { apart, inTexts, modelOf } from '../support/together';
import { answering, PT, Q, wrong, wrongApplied } from '../support/variation-ways';

describe('a bound of a value joined to a part', () => {
  const C = 'part def C { attribute u : Real; assert constraint { u >= 0.0 } assert constraint { u <= 3.0 } }';
  const JOINED: [string, string, string, number[]][] = [
    ['bound to it', 'part def S { attribute t : Real; part c : C; bind t = c.u; }', 'P::S::t', [0, 3]],
    ['it bound to the system', 'part def S { attribute t : Real; part c : C; bind c.u = t; }', 'P::S::t', [0, 3]],
    ['equal to it by an assertion', 'part def S { attribute t : Real; part c : C; assert constraint { t == c.u } }', 'P::S::t', [0, 3]],
    ['a value of it', 'part def S { attribute t : Real = c.u * 2.0; part c : C; }', 'P::S::t', [0, 6]],
    ['bound through a value between', 'part def S { attribute t : Real; attribute v : Real; part c : C; bind v = c.u; bind t = v; }', 'P::S::t', [0, 3]],
    ['in a part that asserts more', 'part def S { attribute t : Real; part c : C { assert constraint { u <= 1.0 } } bind t = c.u; }', 'P::S::t', [0, 1]],
    ['beside another that asserts more', 'part def S { attribute t : Real; part c : C; part d : C { assert constraint { u >= 2.0 } } bind t = c.u; }', 'P::S::t', [0, 3]],
    ['further in', 'part def B { part c : C; } part def S { attribute t : Real; part b : B; bind t = b.c.u; }', 'P::S::t', [0, 3]],
    ['in a part with a quoted name', "part def S { attribute t : Real; part 'my c' : C; bind t = 'my c'.u; }", 'P::S::t', [0, 3]],
    ['of a part', 'part s { attribute t : Real; part c : C; bind t = c.u; }', 'P::s::t', [0, 3]],
    ['of the package', 'part c : C; attribute t : Real; bind t = c.u;', 'P::t', [0, 3]],
    ['of an instance', 'part def S { attribute t : Real; part c : C; bind t = c.u; } part s : S;', 's.t', [0, 3]],
  ];
  // A measure named without its package is asked of a text of its own.
  const shared = inTexts(JOINED.filter(([, , measure]) => measure.startsWith('P::')).map(([, body, measure]) => `${C} ${body} // ${measure}`), async (some) => {
    const texts = await apart(some.map((x) => x.split(' // ')[0]!));
    const all = [];
    for (const [i, t] of texts.entries()) all.push(await boundsReport(t.model, { measure: t.here(some[i]!.split(' // ')[1]!), sense: 'both' }));
    return all;
  });
  it.each(JOINED)('is what the part’s type asserts: %s', async (_, body, measure, bounds) => {
    const r = measure.startsWith('P::') ? await shared(`${C} ${body} // ${measure}`) : await boundsReport(await modelOf(`${C} ${body}`), { measure, sense: 'both' });
    expect(r.bounds.map((b) => b.value)).toEqual(bounds);
  }, 60_000);

  it('is none of what one variant gives', async () => {
    const r = await boundsReport(await modelOf(`${Q} part def S { attribute t : Real; ${PT} bind t = pt.q; }`), { measure: 'P::S::t', sense: 'both' });
    expect(r.bounds.filter((b) => b.value !== null)).toEqual([]);
    expect(r.exitCode).toBe(2);
  }, 60_000);
});

/** A release takes the number a value states, not what kind of quantity what is worked out from it is. */
describe('a value worked out from a released one keeps its unit', () => {
  const POWER = 'b.power >= 600.0 [W] and b.power <= 650.0 [W]';
  const REFUSED = ['inconclusive', 'verification/not-evaluable'];
  const PROVED = ['proved', null];
  it.each([
    ['its value', 'attribute e = capacity / power;', POWER, 'b.e <= 4000.0 [s]', 'b.power', PROVED, 'consistent'],
    // 3544 s, a number of nothing said: `<= 2.0` was proved of it, read in hours.
    ['its value, beside a number', 'attribute e = capacity / power;', POWER, 'b.e <= 2.0', 'b.power', REFUSED, 'inconclusive'],
    ['its value, beside another kind', 'attribute e = capacity / power;', POWER, 'b.e <= 4000.0 [kg]', 'b.power', REFUSED, 'inconclusive'],
    ['its value, through another', 'attribute d = capacity / power; attribute e = d * 2.0;', POWER, 'b.e <= 8000.0 [s]', 'b.power', PROVED, 'consistent'],
    ['its value, through another, beside a number', 'attribute d = capacity / power; attribute e = d * 2.0;', POWER, 'b.e <= 3.0', 'b.power', REFUSED, 'inconclusive'],
    ['an equation', 'attribute e; assert constraint { e == capacity / power }', POWER, 'b.e <= 4000.0 [s]', 'b.power', PROVED, 'consistent'],
    ['an equation, beside a number', 'attribute e; assert constraint { e == capacity / power }', POWER, 'b.e <= 2.0', 'b.power', REFUSED, 'inconclusive'],
    ['a binding', 'attribute d = capacity / power; attribute e; bind e = d;', POWER, 'b.e <= 4000.0 [s]', 'b.power', PROVED, 'consistent'],
    ['a condition', 'attribute e = if power > 620.0 [W] ? capacity / power else 2.0 * capacity / power;', POWER, 'b.e <= 9000.0 [s]', 'b.power', PROVED, 'consistent'],
    ['a value typed a plain number', 'attribute e : Real = capacity / power * 60.0;', POWER, 'b.e <= 1000000.0', 'b.power', REFUSED, 'inconclusive'],
    ['its own value released', 'attribute e = capacity / power;', 'b.e >= 0.0 [s] and b.e <= 3000.0 [s]', 'b.e <= 1.0 [h]', 'b.e', PROVED, 'consistent'],
    ['its own value released, beside a number', 'attribute e = capacity / power;', 'b.e >= 0.0 [s] and b.e <= 3000.0 [s]', 'b.e <= 4000.0', 'b.e', REFUSED, 'inconclusive'],
  ] as const)('by %s', async (_name, e, assumed, relation, free, claim, together) => {
    const m = await modelOf(`part def B { attribute capacity : ISQ::EnergyValue = 640.0 [Wh]; attribute power : ISQ::PowerValue = 650.0 [W]; ${e} } part b : B;
      requirement def R { subject b : B; assume constraint { ${assumed} } require constraint { ${relation} } } satisfy R by b;`);
    expect((await verifyModel(m, { engine: 'smt', free: [free] })).results.map((r) => [r.claim, r.code])).toEqual([claim]);
    expect((await consistencyReport(m, {})).groups.map((g) => g.outcome)).toEqual([together]);
  });
});

/** What a run releases is a value of each instance: what one says of its own is said of no other. */
describe('a value released', () => {
  const X = 'attribute x : Real default = 2.0; assert constraint { x <= 10.0 } assert constraint { x >= -10.0 }';
  const H = `part def H { ${X} }`;
  const r = (subject: string, relation = 's.x >= 0.5') => `requirement r { subject s ${subject}; require constraint { ${relation} } }`;
  const TWO = `part def S { part a : H; part b : H; assert constraint { a.x >= 1.0 } }`;
  const RELEASED: [string, string, string, string][] = [
    ['of a special, asked of any', `${H} part def H2 :> H { assert constraint { x >= 1.0 } } ${r(': H')}`, 'P::H::x', 'design-admitted'],
    ['of a special, asked of it', `${H} part def H2 :> H { assert constraint { x >= 1.0 } } ${r(': H2')}`, 'P::H::x', 'proved'],
    ['of a part, asked of any', `${H} part h : H { assert constraint { x >= 1.0 } } ${r(': H')}`, 'P::H::x', 'design-admitted, and of h proved'],
    ['of a part, asked of it', `${H} part h : H { assert constraint { x >= 1.0 } } ${r('= h')}`, 'P::H::x', 'proved'],
    ['of a part, asked of another', `${H} part h : H { assert constraint { x >= 1.0 } } part k : H; ${r('= k')}`, 'P::H::x', 'design-admitted'],
    ['of one of two parts, asked of the other', `${H} ${TWO} ${r(': S', 's.b.x >= 0.5')}`, 'P::H::x', 'design-admitted'],
    ['of one of two parts, asked of it', `${H} ${TWO} ${r(': S', 's.a.x >= 0.5')}`, 'P::H::x', 'proved'],
    ['of a type, asked of its special', `${H.replace('-10.0', '1.0')} part def H2 :> H; ${r(': H2')}`, 'P::H::x', 'proved'],
    ['derived over it, asked of a part that says nothing', `part def H { ${X} attribute y : Real = x * 2.0; } part h : H { assert constraint { x >= 1.0 } } part k : H; ${r('= k', 's.y >= 1.0')}`, 'P::H::x', 'design-admitted'],
    ['passed on by a bind', `${H} ${TWO.replace('part b', 'attribute t : Real; bind t = a.x; part b')} ${r(': S', 's.t >= 0.5')}`, 'P::H::x', 'proved'],
    ['redefined in a special, by one part of it', `${H} part def H2 :> H { attribute :>> x = 3.0; } part a : H2 { assert constraint { x >= 1.0 } } part b : H2; ${r('= b')}`, 'P::H2::x', 'design-admitted'],
    ['that a part gives itself stays the part’s', `${H} part h : H { attribute :>> x = 3.0; } ${r('= h', 's.x >= 2.5')}`, 'P::H::x', 'proved'],
    ['read by its own name', `${H.replace('default = 2.0', '= 2.0')} ${r(': H', 'P::H::x <= 3.0')}`, 'P::H::x', 'design-admitted'],
  ];
  const released = inTexts(RELEASED.map(([, body, free]) => `${body} // ${free}`), async (some) => {
    const texts = await apart(some.map((x) => x.split(' // ')[0]!));
    const { results } = await verifyModel(texts[0]!.model, { engine: 'smt', free: texts.map((t, i) => t.here(some[i]!.split(' // ')[1]!)) });
    return texts.map((t) => results.filter((x) => t.owns(x.requirement?.qualifiedName)));
  });
  it.each(RELEASED)('%s', async (_, body, free, want) => {
    expect((await released(`${body} // ${free}`)).map((x) => x.claim).join(', and of h ')).toBe(want);
  }, 60_000);

  it('bounds each instance by what is said of it', async () => {
    const m = await modelOf(`${H} part a : H { assert constraint { x >= 1.0 } } part b : H; part def S { part c : H; assert constraint { c.x <= 4.0 } } part s : S;`);
    const range = async (measure: string) => (await boundsReport(m, { measure, sense: 'both', free: ['P::H::x'] })).bounds.map((b) => Number(b.value)).sort((p, q) => p - q);
    expect([await range('P::a::x'), await range('P::b::x'), await range('P::H::x'), await range('s.c.x'), await range('P::s::c::x'), await range('P::S::c::x')]).toEqual([[1, 10], [-10, 10], [-10, 10], [-10, 4], [-10, 4], [-10, 4]]);
  }, 60_000);

  it('is unbounded where nothing is said of it', async () => {
    const m = await modelOf('part def H { attribute x : Real = 2.0; } part def S { part c : H; assert constraint { c.x <= 4.0 } }');
    const of = async (measure: string) => (await boundsReport(m, { measure, sense: 'max', freeAll: true })).bounds.map((b) => [b.outcome, b.value]);
    expect([await of('P::H::x'), await of('P::S::c::x')]).toEqual([[['unbounded', null]], [['optimum', 4]]]);
    const list = await modelOf('part def H { attribute xs : Real[*] = (1.0, 2.0); }');
    expect((await boundsReport(list, { measure: 'P::H::xs', sense: 'max', freeAll: true })).bounds.map((b) => b.outcome)).toEqual(['inconclusive']);
  }, 60_000);

  /** `bind Hi::x = Lo::x;` in a rack is of the rack's parts: of which, where it has two, it does not say. */
  const BY_TYPE = 'part def Hi { attribute x : Real = 12.0; } part def Lo { attribute x : Real = 12.0; }';
  const RACK = 'part def Rack { part high : Hi; part low : Lo; bind Hi::x = Lo::x; }';
  const APART = 'requirement def A { subject s : Rack; require constraint { s.high.x > 10.0 } } requirement def B { subject s : Rack; require constraint { s.low.x < 5.0 } }';
  const NAMED: [string, string, string][] = [
    ['joined', `${BY_TYPE} ${RACK} ${APART}`, 'inconsistent'],
    ['bounded', `${BY_TYPE} ${RACK.replace('bind Hi::x = Lo::x;', 'assert constraint { Hi::x <= 5.0 }')} ${APART}`, 'inconsistent'],
    ['joined, of two', `${BY_TYPE} ${RACK.replace('part low', 'part h2 : Hi; part low')} ${APART}`, 'inconclusive'],
    ['joined, in two racks', `${BY_TYPE} ${RACK} part r1 : Rack; part r2 : Rack; ${APART}`, 'inconclusive'],
  ];
  const together = inTexts(NAMED.map(([, body]) => body), async (some) => {
    const texts = await apart(some);
    const { groups } = await consistencyReport(texts[0]!.model, {});
    return texts.map((t) => groups.filter((g) => t.owns(g.subject?.typeQualifiedName)));
  });
  it.each(NAMED)('named by its type from outside it: %s', async (_, body, want) => {
    expect((await together(body)).map((g) => g.outcome)).toEqual([want]);
  }, 60_000);
});

describe('a usage of which there is none', () => {
  const W = 'part def V { attribute y : Real default = 3.0; } part def W { attribute x : Real default = 3.0; part v : V; }';
  const NONE: [string, string, string][] = [
    ['a part', 'part w : W[0];', 'w.x <= 4.0'],
    ['a range to none', 'part w : W[0..0];', 'w.x <= 4.0'],
    ['further in', 'part w : W[0];', 'w.v.y <= 4.0'],
    ['with a value of its own', 'part w : W[0] { attribute :>> x = 2.0; }', 'w.x <= 4.0'],
    ['a value over it', 'part w : W[0]; attribute t : Real = w.x;', 't <= 4.0'],
    ['bound to it', 'part w : W[0]; attribute t : Real; bind t = w.x;', 't <= 4.0'],
    ['a value', 'attribute t : Real[0] = 3.0;', 't <= 4.0'],
  ];
  const NO_WAYS = NONE.map(([, holds, relation]): Way => ({ name: '', beside: W, holds, relation, truth: '-' }));
  const answersTo = answering(NO_WAYS);
  it.each(NONE)('has no value: %s', async (_, holds, relation) => {
    expect(wrong(await answersTo(NO_WAYS.find((w) => w.holds === holds && w.relation === relation)!), '-')).toEqual([]);
  }, 60_000);

  it('and one it is redefined in has none', async () => {
    expect(wrongApplied(await askApplied(`${W} part def G { part w : W[0]; } requirement r { subject s : G; require constraint { s.w.x <= 4.0 } } part g : G { part :>> w { attribute :>> x = 2.0; } } satisfy r by g;`), ['-'])).toEqual([]);
  }, 60_000);

  it.each([
    ['of a W that states its value with `=`', 'part def W { attribute k : Real = 3.0; attribute t : Real = k; constraint c { t <= 4.0 } } part w : W[0];'],
    ['of a W with a part that selects a variant', `${Q} part def Fam { ${PT} } part def W { part f : Fam { part :>> pt = pt::va; } constraint c { f.pt.q <= 2.0 } } part w : W[0];`],
    ['of a W with a value over a variation', `${Q} part def W { ${PT} attribute t : Real = pt.q; constraint c { t <= 2.0 } } part w : W[0];`],
  ])('and no check stands at what a reading adds for it: %s', async (_, body) => {
    const m = await modelOf(body);
    expect(new ModelApi(m).checkConstraints().filter((c) => !m.has(c.id.split('@')[0]!)).map((c) => c.message)).toEqual([]);
  }, 60_000);

  it('is said to be none', () => {
    const [verify] = commandLine(`${W} part def G { part w : W[0]; } requirement r { subject s : G; require constraint { s.w.x <= 4.0 } }`, [['verify', '--engine', 'smt']]);
    expect(verify!.code).toBe(2);
    expect(verify!.text).toContain('`w` in P::G has the multiplicity [0]: there is none in any instance');
  }, 60_000);
});
