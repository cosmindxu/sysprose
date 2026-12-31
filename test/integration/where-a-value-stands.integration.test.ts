/**
 * What is written in the body of a part is of that part's own features (KerML 7.4.6.3), whatever its type says of them; and a flow carries
 * a value from one place to another, whether or not the type gives that value a number. So a value is told by where it stands in the
 * system, never by the feature of the type. `refine`, `fault-tree` and `compose`; each answer is worked out by hand.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Model } from '@core/index';
import { composeReport, faultTreeReport, refinementReport } from '../../src/api/verification';
import { assume, load, need, requirement } from '../support/asked-of-systems';

// Each case loads a model and asks a solver several questions; a busy machine takes its time.
vi.setConfig({ testTimeout: 60_000 });

const answers = async (body: string): Promise<string[]> => {
  const model = await load(body);
  const [[r], [t]] = [(await refinementReport(model)).groups, (await faultTreeReport(model)).groups];
  return [r!.outcome, `${t!.outcome} ${t!.cutSets.map((c) => `{${c.events.map((e) => e.split('::').at(-1)!).sort().join(', ')}}`).sort().join(' ')}`.trim()];
};

const GIVEN: [string, string][] = [['no value', ''], ['a value worked out', ' = y + 1.0'], ['a number', ' = 1.0'], ['a default', ' default = 1.0']];
const WAYS: [string, string][] = [['bind x = d.x;', 'bind'], ['bind d.x = x;', 'bind'], ['flow from x to d.x;', 'flow'], ['flow from d.x to x;', 'flow']];
/** Two parts of one type, `a` with `one` in its body and `c` with `other`, of the system the last says. */
const HELD: [string, (one: string, other: string) => string, string, string][] = [
  ['in the type of the system', (one, other) => `part def T { part a : C { ${one} } part c : C { ${other} } } part t0 : T;`, 'T', 't0'],
  ['in the usage', (one, other) => `part def T { part a : C; part c : C; } part t0 : T { part :>> a { ${one} } part :>> c { ${other} } } part t1 : T;`, 'T', 't0'],
  ['in a special type, under other names', (one, other) => `part def T0 { part a0 : C; part c0 : C; } part def T :> T0 { part a :>> a0 { ${one} } part c :>> c0 { ${other} } } part t0 : T;`, 'T', 't0'],
  ['one level down', (one, other) => `part def M { part a : C { ${one} } part c : C { ${other} } } part def T { part m : M; } part t0 : T;`, 'T', 't0'],
];
const model = (value: string, held: (typeof HELD)[number], one: string, other: string, promised: string, owed: string): string => {
  const at = held[0] === 'one level down' ? 'm.' : '';
  return `part def D { attribute x : Real; } part def C { attribute y : Real; attribute x : Real${value}; part d : D; } ${held[1](one, other)} ${requirement('r0', 'C', need(`x.${promised} <= 4.0`))} satisfy r0 by t0.${at}a; ${requirement('rs', held[2], need(`x.${at}${owed} <= 4.0`))} satisfy rs by ${held[3]};`;
};

describe.each(GIVEN)('with %s in the type', (_, value) => {
  describe.each(HELD.map((h) => [h[0], h] as const))('and what joins two values in the body of a part, %s', (_where, held) => {
    it.each(WAYS)('`%s` is of that part, and of no other of its type', async (way) => {
      // Both parts: nothing is promised of c, and nothing joins it to a.
      expect(await answers(model(value, held, way, way, 'd.x', 'c.d.x'))).toEqual(['not-refined', 'top-event-open']);
      // And of a it is so, whatever the other holds. A flow to an x that has a value of its own gives it another at some time: when is not said.
      const right = way === 'flow from d.x to x;' && value.startsWith(' =') ? ['inconclusive', 'inconclusive'] : ['refined', 'cut-sets {r0}'];
      expect(await answers(model(value, held, way, '', 'd.x', 'a.x'))).toEqual(right);
      expect(await answers(model(value, held, way, way, 'x', 'a.d.x'))).toEqual(right);
    });
  });
});

const JOINED: [string, string, string, string, string][] = [
  ['two parts of one type', 'part def A { attribute m : Real@; } part def B :> A;', 'A', 'm', 'm'],
  ['ports of one type', 'port def Q { attribute m : Real@; } part def A { port p : Q; } part def B { port p : Q; }', 'B', 'p.m', 'p.m'],
  ['two values of one type', 'attribute def V { attribute m : Real@; } part def A { attribute v : V; } part def B { attribute v : V; }', 'B', 'v.m', 'v.m'],
  ['two features of two types', 'part def A { attribute m : Real@; } part def B { attribute k : Real@; }', 'B', 'm', 'k'],
];
describe.each(GIVEN.filter(([, v]) => v !== ' = y + 1.0'))('a flow between two parts, with %s in the type', (_, value) => {
  it.each(JOINED)('is read as a binding is: %s', async (_name, types, b, from, to) => {
    const at = (way: string, far: string): string => `${types.replace(/@/g, value)} part def S { part a : A; part b : ${b}; ${way} } part s0 : S; ${requirement('ra', 'A', need(`x.${from} <= 5.0`))} satisfy ra by S::a; ${far}`;
    for (const way of [`flow from a.${from} to b.${to};`, `bind b.${to} = a.${from};`]) {
      expect(await answers(at(way, `${requirement('rs', 'S', need(`x.b.${to} <= 5.0`))} satisfy rs by s0;`)), way).toEqual(['refined', 'cut-sets {ra}']);
      expect(await answers(at(way, `${requirement('rs', 'S', need(`x.b.${to} <= 4.0`))} satisfy rs by s0;`)), way).toEqual(['not-refined', 'top-event-open']);
      for (const [most, right] of [['5.0', 'discharged'], ['4.0', 'refuted']]) {
        const { result } = await composeReport(await load(at(way, `${requirement('Of', b, assume(`x.${to} <= ${most}`), need(`x.${to} <= 9.0`))} satisfy Of by S::b;`)));
        expect(result!.rows.filter((r) => r.contract.qualifiedName.endsWith('::Of')).map((r) => r.outcome), way).toEqual([right]);
      }
    }
  });
  it('and where one promise is of both parts, only both together break what is owed', async () => {
    const at = (way: string): string => `part def C { attribute m : Real${value}; } part def S { part a : C; part b : C; ${way} } part s0 : S; ${requirement('r0', 'C', need('x.m <= 4.0'))} satisfy r0 by C; ${requirement('rs', 'S', need('x.b.m <= 4.0'))} satisfy rs by s0;`;
    for (const way of ['flow from a.m to b.m;', 'bind b.m = a.m;']) expect(await answers(at(way)), way).toEqual(['refined', 'cut-sets {a, b}']);
  });
  it('and a bare `connect` read as an equality is too', async () => {
    const m = await load(`part def C { attribute m : Real${value}; } part def S { part a : C; part b : C; connect a.m to b.m; } part s0 : S; ${requirement('r0', 'C', need('x.m <= 4.0'))} satisfy r0 by S::a; ${requirement('rs', 'S', need('x.b.m <= 4.0'))} satisfy rs by s0;`);
    expect((await refinementReport(m, { connectionsAsEqualities: true })).groups.map((g) => g.outcome)).toEqual(['refined']);
  });
});

const ELSEWHERE: [string, string, string, string?][] = [
  ['the part beside it', 'part def T { part a : C; part c : C { bind x = a.x; } }', 'c.x'],
  ['the part beside it, the other way about', 'part def T { part a : C { bind x = c.x; } part c : C; }', 'c.x'],
  ['a value further down, of the part beside it', 'part def T { part a : C { bind d.x = c.x; } part c : C; }', 'c.x', 'd.x'],
  ['the part beside it, by a flow', 'part def T { part a : C { flow from x to c.x; } part c : C; }', 'c.x'],
  ['a value of the system', 'part def T { attribute w : Real; part a : C { bind x = w; } part c : C { bind x = w; } }', 'c.x'],
  ['the part beside it, by a reference', 'part def T { part a : C; ref part r : C = a; part c : C { bind x = r.x; } }', 'c.x'],
  ['the part it is in', 'part def T { part a : C { part e : C { bind x = a.x; } } }', 'a.e.x'],
  ['a third part, by way of a second', 'part def T { part a : C; part b : C; part c : C; flow from a.x to b.x; flow from b.x to c.x; }', 'c.x'],
];
describe.each(GIVEN)('with %s in the type, a value joined to one that stands elsewhere', (_, value) => {
  it.each(ELSEWHERE)('is that one: %s', async (_name, types, owed, promised = 'x') => {
    expect(await answers(`part def D { attribute x : Real; } part def C { attribute y : Real; attribute x : Real${value}; part d : D; } ${types} part t0 : T; ${requirement('r0', 'C', need(`x.${promised} <= 4.0`))} satisfy r0 by t0.a; ${requirement('rs', 'T', need(`x.${owed} <= 4.0`))} satisfy rs by t0;`)).toEqual(['refined', 'cut-sets {r0}']);
  });
});

describe.each([['no value', ''], ['a number', ' = 1.0'], ['a default', ' default = 1.0']])('two that may be all of several, with %s in the type', (_, value) => {
  const several = (promises: string): string => `part def C { attribute y : Real${value}; } part def M { part ks : C[2]; part e1 : C[1] :> ks; part e2 : C :> ks; } part def S { part m : M; } ${promises} ${requirement('Top', 'S', need('x.m.ks.y >= 2.0'))} satisfy Top by S;`;
  it.each([
    ['of the part around them', `${requirement('mr', 'M', need('(x.e1.y >= 2.0) and (x.e2.y >= 3.0)'))} satisfy mr by M;`],
    ['of each', `${requirement('m1', 'C', need('x.y >= 2.0'))} satisfy m1 by M::e1; ${requirement('m2', 'C', need('x.y >= 3.0'))} satisfy m2 by M::e2;`],
  ])('what is promised %s may be said of all: neither refined nor broken is told', async (_name, promises) => {
    const m = await load(several(promises));
    expect((await refinementReport(m)).groups.map((g) => g.outcome)).toEqual(['inconclusive']);
    expect((await faultTreeReport(m)).groups.map((g) => g.outcome)).not.toContain('top-event-open');
  });
});

describe('what the system assumes is assumed of every system it is asked of', () => {
  // The assumption is of a value that no instance has as its own: c holds the number in its body.
  const asked = (by: string, assumed: string): string => `part def C { attribute y : Real; } part def S0 { part c : C { attribute :>> y = 4.0; } part d : C; attribute t : Real; } part def S :> S0 { bind t = d.y; } part s1 : S;
    ${requirement('Sub', 'C', need('x.y >= 5.0'))} satisfy Sub by S0::c; ${requirement('Top', 'S0', assume(assumed), need('x.t <= 2.0'))} ${by}`;
  it.each([
    ['the usage alone', 'satisfy Top by s1;', 1],
    ['the usage beside its type', 'satisfy Top by S; satisfy Top by s1;', 2],
    ['the usage beside the general type', 'satisfy Top by s1; satisfy Top by S0;', 2],
  ])('and where it cannot hold with what is promised, nothing is claimed: %s', async (_name, by, count) => {
    const m = await load(asked(by, 'x.c.y <= 1.0'));
    expect((await refinementReport(m)).groups.map((g) => g.outcome)).toEqual(Array.from({ length: count }, () => 'vacuous'));
    expect((await faultTreeReport(m)).groups.map((g) => g.outcome)).toEqual(Array.from({ length: count }, () => 'vacuous'));
  });
});

describe('where no system can be, nothing is said of one', () => {
  it('and what a connection asserts counts with the numbers it leads to', async () => {
    // c.y >= d.y = LIM = 1.0, and c.y <= 0.0 is promised. LIM is read by the assertion alone.
    const m = (joined: string, most: string): string => `attribute LIM : Real = 1.0; part def C { attribute y : Real; } connection def F { end part a : C; end part b : C; assert constraint { a.y >= b.y } } part def S { part c : C; part d : C; assert constraint { d.y == LIM } ${joined} } ${requirement('r', 'C', need(`x.y <= ${most}`))} satisfy r by S::c; ${requirement('Top', 'S', need('x.c.y <= 2.5'))} satisfy Top by S;`;
    for (const joined of ['connection i : F connect c to d;', 'assert constraint { c.y >= d.y }']) {
      expect(await answers(m(joined, '0.0')), joined).toEqual(['vacuous', 'vacuous']);
      expect(await answers(m(joined, '2.0')), joined).toEqual(['refined', 'cut-sets {r}']);
    }
  });
  it('and a number the type of a part gives it is one design\'s, and makes no system one that cannot be', async () => {
    // d.u is 1.0 as C has it and `u == y`, where `d.y > 5.0` is promised: with another number d keeps it.
    const m = await load(`part def C { attribute y : Real; attribute u : Real = 1.0; assert constraint { u == y } } part def S { part c : C; part d : C; assert constraint { c.y >= d.y } } ${requirement('r', 'C', need('x.y > 5.0'))} satisfy r by S::d; ${requirement('Top', 'S', need('x.c.u + x.d.y >= 3.0'))} satisfy Top by S;`);
    expect((await refinementReport(m)).groups.map((g) => g.outcome)).toEqual(['inconclusive']);
  });
  it('and a value that cannot be read is looked at where a promise beside the question reads it', async () => {
    // q is y, in words the tool does not read: `y > q` cannot be kept. `y > 0.0` can, and says nothing of q.
    const asked = async (kept: string, most: string): Promise<string[]> => {
      const { result } = await composeReport(await load(`part def C { attribute y : Real; attribute q : Real = y as Real; } part def N { attribute g : Real; } part def S { part c : C; part d : C; part n : N; bind n.g = d.y; } part s1 : S;
        ${requirement('A', 'C', need(kept))} satisfy A by S::c; ${requirement('B', 'C', need('x.y <= 2.0'))} satisfy B by S::d; ${requirement('Of', 'N', assume(`x.g <= ${most}`), need('x.g <= 9.0'))} satisfy Of by S::n;`));
      return result!.rows.filter((r) => r.contract.qualifiedName.endsWith('::Of')).map((r) => r.outcome);
    };
    for (const most of ['1.0', '3.0']) expect(await asked('x.y > x.q', most), most).toEqual(['undecided']);
    expect(await asked('x.y > 0.0', '1.0')).toEqual(['refuted']);
    expect(await asked('x.y > 0.0', '3.0')).toEqual(['discharged']);
  });
});

describe.each([['no value', ''], ['a number', ' = 1.0'], ['a default', ' default = 1.0']])('a part that may be absent, with %s in the type', (_, value) => {
  // What is owed holds by d alone, and k may be there or not. Asked of the system without k, nothing that reads k is left.
  it('is left out with all that is said of it, and the answer ends', async () => {
    const m = async (owed: string): Promise<string[]> => (await refinementReport(await load(`part def C { attribute y : Real; attribute x : Real${value}; } part def M { part k : C [0..1]; } part def S { part m : M; part ds : C[2]; part d : C[1] :> ds; }
      ${requirement('mr', 'M', need('x.k.x >= 2.0'))} satisfy mr by S::m; ${requirement('r', 'C', need('x.y > 3.0'))} satisfy r by S::ds; ${requirement('Top', 'S', need(owed))} satisfy Top by S;`))).groups.map((g) => g.outcome);
    expect(await m('x.d.y >= 2.0')).toEqual(['refined']);
    expect(await m('x.d.y >= 4.0')).toEqual(['not-refined']);
  }, 20_000);
});

it('a part that has broken one promise still keeps the others, and may be all of several with these', async () => {
  // d may be both of ds: then ds.y is d.y, above 1.0 by q, and the sum is above 2.0 whatever becomes of p.
  const m = (number: string): Promise<Model> => load(`part def C { attribute y : Real; } part def S { part ds : C[2]; part d : C${number} :> ds; } ${requirement('p', 'C', assume('x.y >= 2.0'), need('x.y >= 1.0'))} satisfy p by S::ds; ${requirement('q', 'C', need('x.y > 1.0'))} satisfy q by S::ds;
    ${requirement('Top', 'S', need('x.d.y + x.ds.y >= 2.0'))} satisfy Top by S;`);
  const events = (of: readonly { events: string[] }[]): string[] => of.map((c) => c.events.map((e) => e.replace(/\w+::/g, '')).sort().join(', ')).sort();
  const [open] = (await faultTreeReport(await m(''))).groups;
  expect(events(open!.cutSets)).toEqual(['q on d']);
  expect(events(open!.undecided)).toContain('p on d, q on ds');
  expect(events((await faultTreeReport(await m('[1]'))).groups[0]!.cutSets)).toEqual(['q on d', 'q on ds']);
}, 60_000);

describe('what is written in a feature of an heir names the parts the heir has', () => {
  // S gives its d a number, so `d.v.m` leads to what S says of d; in s1 it is s1's d all the same.
  const asked = (inside: string, assumed: string, owed: string): string => `attribute def V { attribute m : Real; } part def C { attribute v : V; attribute u : Real; } part def S0 { part c : C; part d : C; attribute w : V; }
    part def S :> S0 { part :>> d { attribute :>> v { attribute :>> m = 2.0; } } } part s1 : S { ${inside} }
    ${requirement('r', 'C', need('x.u <= 2.0'))} satisfy r by S0::c; ${requirement('Top', 'S0', assume(assumed), need(owed))} satisfy Top by s1;`;
  it.each([
    ['a value inside a value', 'attribute :>> w { attribute :>> m = d.v.m; }', 'x.w.m'],
    ['a value of a part', 'part :>> c { attribute :>> u = d.v.m; }', 'x.c.u'],
  ])('%s', async (_name, inside, given) => {
    expect((await answers(asked(inside, `${given} <= 2.0`, 'x.d.v.m <= 2.0')))[0]).toBe('refined');
    expect((await answers(asked(inside, `${given} <= 2.0`, 'x.d.v.m <= 1.0')))[0]).toBe('not-refined');
  });
  it('and a usage named by its own name is that one', async () => {
    // e is of the package, and no part of s1: what is assumed of w says nothing of s1's d.
    const m = await load(`part e : S; ${asked('attribute :>> w { attribute :>> m = e.d.v.m; }', 'x.w.m <= 2.0', 'x.d.v.m <= 2.0')}`);
    expect((await refinementReport(m)).groups.map((g) => g.outcome)).not.toContain('refined');
  });
});

describe('what a `satisfy` says in its own body is not read, and nothing is claimed of what it says it of', () => {
  const PARTS = 'part def C { attribute y : Real; } part def S { part c : C; part d : C; bind c.y = d.y; } part s0 : S;';
  const LIMIT = (name: string, of: string, given: string): string => `requirement ${name} { subject x : ${of}; attribute lim : Real default = 5.0; require constraint { ${given} <= lim } }`;
  const BODY = '{ attribute :>> lim = 3.0; }';
  const outcomes = async (body: string): Promise<{ said: string[]; words: string }> => {
    const m = await load(body);
    const [r, t] = [(await refinementReport(m)).groups, (await faultTreeReport(m)).groups];
    return { said: [...r.map((g) => g.outcome), ...t.map((g) => g.outcome)], words: [...r, ...t].map((g) => g.detail).join('\n') };
  };
  it.each([
    ['of what the system owes', (b: string) => `${requirement('r', 'C', need('x.y <= 4.0'))} satisfy r by S::c; ${LIMIT('Top', 'S', 'x.c.y')} satisfy Top by s0${b}`],
    ['of what a part promises', (b: string) => `${LIMIT('r', 'C', 'x.y')} satisfy r by S::c${b} ${requirement('Top', 'S', need('x.c.y <= 6.0'))} satisfy Top by s0;`],
    ['written in the part', (b: string) => `${requirement('r', 'C', need('x.y <= 4.0'))} satisfy r by S::c; ${LIMIT('Top', 'S', 'x.c.y')} part s1 : S { satisfy Top${b} }`],
  ])('%s', async (_name, asked) => {
    const { said, words } = await outcomes(`${PARTS} ${asked(` ${BODY}`)}`);
    expect(said).toEqual(['inconclusive', 'inconclusive']);
    expect(words).toContain('the body of its `satisfy`');
    // The limit it has elsewhere is not told as the one it has there.
    expect(words).not.toContain('lim == 5');
    for (const nothing of [';', ' { doc /* agreed */ }']) expect((await outcomes(`${PARTS} ${asked(nothing)}`)).said, nothing).toEqual(['refined', 'cut-sets']);
  });
  it('and what it may assume beside is not left out', async () => {
    const { said } = await outcomes(`${PARTS} ${requirement('r', 'C', need('x.y <= 4.0'))} satisfy r by S::c; ${requirement('q', 'C', need('x.y <= 9.0'))} satisfy q by S::d { assume constraint { 1.0 >= 2.0 } } ${requirement('Top', 'S', need('x.c.y <= 6.0'))} satisfy Top by s0;`);
    expect(said).toEqual(['inconclusive', 'inconclusive']);
  });
  it('nor is it a promise that gives what another part assumes', async () => {
    const asked = async (b: string): Promise<[string, string][]> => {
      const { result } = await composeReport(await load(`${PARTS} ${LIMIT('r', 'C', 'x.y')} satisfy r by S::c${b} ${requirement('q', 'C', assume('x.y <= 6.0'), need('x.y <= 9.0'))} satisfy q by S::d;`));
      return result!.rows.map((r) => [r.outcome, r.detail]);
    };
    expect((await asked(';')).map(([o]) => o)).toEqual(['discharged']);
    const [[outcome, detail]] = (await asked(` ${BODY}`)) as [[string, string]];
    expect(outcome).toBe('undecided');
    expect(detail).toContain('the body of its `satisfy`');
  });
});

describe('a number of the package that only a joint reads', () => {
  const g = (joint: string, inUsage = ''): string => `attribute g : Real = 3.0; part def C { attribute y : Real; } part def S { part c : C; part d : C; ${joint} } part s0 : S${inUsage === '' ? ';' : ` { ${inUsage} }`} ${requirement('r', 'C', need('x.y <= 9.0'))} satisfy r by S::d;`;
  const owed = (most: string): string => `${requirement('Top', 'S', need(`x.c.y <= ${most}`))} satisfy Top by s0;`;
  it.each([
    ['a binding', 'bind c.y = g;', ''],
    ['a binding, the other way round', 'bind g = c.y;', ''],
    ['a flow', 'flow from g to c.y;', ''],
    ['a binding in the usage', '', 'bind c.y = g;'],
    ['an assertion', 'assert constraint { c.y == g }', ''],
  ])('is that number: %s', async (_name, joint, inUsage) => {
    expect(await answers(`${g(joint, inUsage)} ${owed('4.0')}`)).toEqual(['refined', 'no-cut-set']);
    expect(await answers(`${g(joint, inUsage)} ${owed('2.0')}`)).toEqual(['not-refined', 'top-event-open']);
  });
  it('and `compose` reads it as well', async () => {
    const asked = async (least: string): Promise<string[]> => {
      const { result } = await composeReport(await load(`attribute g : Real = 9.0; part def A { attribute u : Real; } part def B { attribute v : Real; } part def S { part a : A; part b : B; bind a.u = b.v; bind b.v = g; }
        ${requirement('pb', 'B', need('x.v >= 1.0'))} satisfy pb by S::b; ${requirement('ra', 'A', assume(`x.u >= ${least}`), need('x.u >= 0.0'))} satisfy ra by S::a;`));
      return result!.rows.map((r) => r.outcome);
    };
    expect(await asked('5.0')).toEqual(['discharged']);
    expect(await asked('10.0')).not.toContain('discharged');
  });
});

it('where the values the model gives contradict each other, that is said, and not laid to what is promised', async () => {
  const m = await load(`part def C { attribute u : Real; attribute k : Real = 2.0; attribute y : Real = u * k; } part def S { part c : C { attribute :>> k = 5.0; } } part s0 : S;
    ${requirement('r', 'C', need('x.u <= 2.0'))} satisfy r by S::c; ${requirement('Top', 'S', need('x.c.y <= 4.0'))} satisfy Top by s0;`);
  for (const g of [...(await refinementReport(m)).groups, ...(await faultTreeReport(m)).groups]) {
    expect(g.outcome).toBe('vacuous');
    expect(g.detail).toContain('what the model states of its own values, whatever is promised, cannot hold together');
    expect(g.detail).not.toContain('the sub-contracts, the connections');
  }
});

it('every clause of what is owed is asked of a usage, those too that say of it what they say of its type', async () => {
  // c.y is 4.0 and `x.c.y <= 1.0` is owed: that clause reads the same for s1 as for S, and is owed of s1 all the same.
  const m = async (most: string): Promise<string[]> => {
    const loaded = await load(`part def C { attribute y : Real; } part def S0 { part c : C { attribute :>> y = 4.0; } part d : C; attribute t : Real; } part def S :> S0 { bind t = d.y; } part s1 : S;
      ${requirement('r', 'C', need('x.y <= 3.0'))} satisfy r by S0::d; ${requirement('Top', 'S0', need('x.t <= 3.0'), need(`x.c.y <= ${most}`))} satisfy Top by S; satisfy Top by s1;`);
    return [...(await refinementReport(loaded)).groups, ...(await faultTreeReport(loaded)).groups].map((g) => g.outcome);
  };
  expect(await m('1.0')).toEqual(['not-refined', 'not-refined', 'top-event-open', 'top-event-open']);
});

it('`compose` counts what a part asserts with the number of the package it reads, where a promise beside clashes with it', async () => {
  // Each C has `z >= 1.0`, by LIM. With `z <= 0.0` promised of c there is no such c, and nothing is discharged by it.
  const asked = async (most: string): Promise<string[]> => {
    const { result } = await composeReport(await load(`attribute LIM : Real = 1.0; part def C { attribute y : Real; attribute z : Real; assert constraint { z >= LIM } } part def N { attribute g : Real; } part def S { part c : C; part n : N; bind n.g = c.y; }
      ${requirement('r', 'C', need('x.y <= 0.0'))} satisfy r by S::c; ${requirement('q', 'C', need(`x.z <= ${most}`))} satisfy q by S::c; ${requirement('Of', 'N', assume('x.g <= 3.0'), need('x.g <= 9.0'))} satisfy Of by S::n;`));
    return result!.rows.map((r) => r.outcome);
  };
  expect(await asked('0.0')).toEqual(['undecided']);
  expect(await asked('2.0')).toEqual(['discharged']);
});

it('a default is there to be given anew, and is none of a part that has broken its promise', async () => {
  // y is k, which is 2.0 unless c says otherwise, and c promises `y <= 3.0`. With that broken nothing keeps k.
  expect(await answers(`part def C { attribute k : Real default = 2.0; attribute y : Real = k; } part def S { part c : C; } part s0 : S; ${requirement('r', 'C', need('x.y <= 3.0'))} satisfy r by S::c; ${requirement('Top', 'S', need('x.c.y <= 3.0'))} satisfy Top by s0;`)).toEqual(['refined', 'cut-sets {r}']);
});

it('two systems joined to one number of a package have nothing of each other', async () => {
  // e.y is 5.0 and g, so there is no T as it is written. S has no part of it.
  for (const g of ['attribute g : Real = 2.0;', 'attribute h : Real = 1.0; attribute g : Real = h + 1.0;']) {
    const asked = (most: string): string => `${g} part def C { attribute y : Real; } part def S { part c : C; part d : C; bind c.y = g; } part def T { part e : C { attribute :>> y = 5.0; } bind e.y = g; } part t1 : T;
      ${requirement('r', 'C', need('x.y <= 4.0'))} satisfy r by S::d; ${requirement('Top', 'S', need(`x.c.y + x.d.y <= ${most}`))} satisfy Top by S;`;
    expect(await answers(asked('6.0')), g).toEqual(['refined', 'cut-sets {r}']);
    expect(await answers(asked('5.0')), g).toEqual(['not-refined', 'top-event-open']);
  }
});

describe('a part of a system is asked about as it stands in that system', () => {
  // m alone is as it should be. Of c, beside it, `y >= 3.0` is promised, and y is x: with x at most 2.0 there is no such S, and so no such m.
  const asked = (beside: string, of = 'part def C { attribute y : Real; attribute x : Real; assert constraint { x == y } }'): string => `attribute g : Real = 2.0; ${of} part def M { part k : C; } part def S { part c : C; part m : M; ${beside} }
    ${requirement('r', 'C', need('x.y >= 3.0'))} satisfy r by S::c; ${requirement('p', 'C', need('x.y >= 1.5'))} satisfy p by M::k; ${requirement('mr', 'M', need('x.k.y >= 1.0'))} satisfy mr by S::m;`;
  it.each([
    ['an assertion', 'assert constraint { c.x <= 2.0 }'],
    ['an assertion that reads the package', 'assert constraint { c.x == g }'],
    ['a binding to a number of the package', 'bind c.x = g;'],
    ['a flow from one', 'flow from g to c.x;'],
  ])('and where that cannot be built nothing is claimed of the part, with %s', async (_name, beside) => {
    expect(await answers(asked(beside))).toEqual(['vacuous', 'vacuous']);
    expect(await answers(asked(beside).replace('x.y >= 3.0', 'x.y >= 2.0'))).toEqual(['refined', 'cut-sets {p}']);
  });
  it('nor where what is beside it is joined to it', async () => {
    // k.y is c.x, which is c.y, which is g.
    const m = (g: string): string => `attribute g : Real = ${g}; part def C { attribute y : Real default = 1.0; attribute x : Real; } part def M { part k : C; } part def S { part c : C { flow from y to x; } part m : M; assert constraint { c.x == m.k.y } bind g = c.y; }
      ${requirement('p', 'C', need('x.y >= 2.0'))} satisfy p by M::k; ${requirement('mr', 'M', need('x.k.y >= 1.5'))} satisfy mr by S::m;`;
    expect(await answers(m('1.0'))).toEqual(['vacuous', 'vacuous']);
    expect((await answers(m('2.0')))[0]).not.toBe('vacuous');
  });
});

describe('a quotient is a value only where its divisor is not 0, in what stands beside the question too', () => {
  // Nothing asked about reads d. With y = 0 the quotient of d has no value, and what is asserted of it does not hold.
  const asked = (type: string, beside: string, system = ''): string => `part def C { attribute y : Real; attribute u : Real; ${type} } part def S { part c : C; part d : C { ${beside} } ${system} }
    ${requirement('r', 'C', need('x.y >= 1.0'))} satisfy r by S::c; ${requirement('Top', 'S', need('x.c.y >= 0.5'))} satisfy Top by S;`;
  it.each([
    ['the quotient of two values that are one', 'attribute q : Real = u / y; bind y = u;', 'assert constraint { q < 0.0 }', ''],
    ['a divisor that is 0', 'attribute q : Real = u / y;', 'assert constraint { y == 0.0 } assert constraint { q <= 1.0 }', ''],
    ['a quotient within the assertion', '', 'assert constraint { y == 0.0 } assert constraint { u / y <= 1.0 }', ''],
    ['a value worked out from the quotient', 'attribute q : Real = u / y; attribute w : Real = q + 1.0;', 'assert constraint { y == 0.0 } assert constraint { w <= 1.0 }', ''],
    ['the quotient in the system', '', 'assert constraint { y == 0.0 }', 'attribute t : Real = d.u / d.y; assert constraint { t <= 1.0 }'],
  ])('nothing is claimed with %s', async (_name, type, beside, system) => {
    const model = await load(asked(type, beside, system));
    const [r] = (await refinementReport(model)).groups;
    const [t] = (await faultTreeReport(model)).groups;
    expect([r!.outcome, t!.outcome]).toEqual(['inconclusive', 'inconclusive']);
    expect(JSON.stringify(r)).toContain('divides by 0');
    // The same with a system that breaks what is owed: no refutation either.
    expect((await answers(asked(type, beside, system).replace('x.c.y >= 0.5', 'x.c.y >= 2.0')))[0]).toBe('inconclusive');
  });
  it.each([
    ['a quotient nobody reads', 'attribute q : Real = u / y;', 'assert constraint { y == 0.0 }'],
    ['one read only by a value nobody reads', 'attribute q : Real = u / y; attribute w : Real = q + 1.0;', 'assert constraint { y == 0.0 }'],
    ['a condition that holds before it divides', '', 'assert constraint { y == 0.0 } assert constraint { y == 0.0 or u / y <= 1.0 }'],
    ['an if whose other branch divides', '', 'assert constraint { y == 0.0 } assert constraint { (if y == 0.0 ? 0.0 else u / y) <= 1.0 }'],
    ['a value whose other branch divides', 'attribute q : Real = if y == 0.0 ? 0.0 else u / y;', 'assert constraint { y == 0.0 } assert constraint { q <= 1.0 }'],
    ['a divisor that may be another', 'attribute q : Real = u / y;', 'assert constraint { q < 0.0 }'],
  ])('and a divisor of 0 is no contradiction with %s', async (_name, type, beside) => {
    expect(await answers(asked(type, beside))).toEqual(['refined', 'cut-sets {r}']);
    expect(await answers(asked(type, beside).replace('x.c.y >= 0.5', 'x.c.y >= 2.0'))).toEqual(['not-refined', 'top-event-open']);
  });
  it('`compose` discharges nothing by a part that has none', async () => {
    const outcomes = async (y: string): Promise<string[]> => (await composeReport(await load(`part def C { attribute y : Real; attribute u : Real; } part def N { attribute g : Real; } part def S { part c : C; part d : C { assert constraint { y == ${y} } assert constraint { u / y <= 1.0 } } part n : N; bind n.g = c.y; }
      ${requirement('r', 'C', need('x.y <= 1.0'))} satisfy r by S::c; ${requirement('Of', 'N', assume('x.g <= 3.0'), need('x.g <= 9.0'))} satisfy Of by S::n;`))).result!.rows.map((r) => r.outcome);
    expect(await outcomes('0.0')).toEqual(['undecided']);
    expect(await outcomes('1.0')).toEqual(['discharged']);
  });
  it('nor is one in what a promise assumes', async () => {
    const m = `part def C { attribute y : Real; attribute u : Real; } part def S { part c : C; } ${requirement('r', 'C', need('x.u <= 1.0'))} satisfy r by S::c; ${requirement('z', 'C', need('x.y == 0.0'))} satisfy z by S::c;
      ${requirement('a', 'C', assume('x.u / x.y >= 1.0'), need('x.u >= 5.0'))} satisfy a by S::c; ${requirement('Top', 'S', need('x.c.u <= 2.0'))} satisfy Top by S;`;
    expect((await answers(m))[0]).not.toBe('vacuous');
  });
});

it('an assertion a part down in a usage is about the part it names, where the type gives the value a number too', async () => {
  // y >= 2.0 is promised of c, and chk asserts another number of the same c: there is no such s1.
  const m = (y: string, k: string, said = 'c.y == 1.0'): string => `part def C { attribute y : Real${y}; attribute u : Real; } part def S { part c : C; part d : C; } part s1 : S { attribute t : Real = 1.0; part chk { assert constraint { ${said} } } }
    ${requirement('r', 'C', need('x.y >= 2.0'))} satisfy r by S::c; ${requirement('Top', 'S', need(`x.c.y >= ${k}`))} satisfy Top by s1;`;
  for (const y of [' = 1.0', ' default = 1.0']) for (const k of ['1.0', '3.0']) {
    expect(await answers(m(y, k)), y + k).toEqual(['vacuous', 'vacuous']);
    expect(await answers(m(y, k, 'c.y == t')), y + k).toEqual(['vacuous', 'vacuous']);
  }
  expect((await answers(m(' default = 1.0', '1.0', 'c.y >= 2.0')))[0]).toBe('refined');
  expect((await answers(m(' default = 1.0', '3.0', 'c.y >= 2.0')))[0]).toBe('not-refined');
  // And one of d is none of c.
  expect((await answers(m(' default = 1.0', '1.0', 'd.y == 1.0')))[0]).toBe('refined');
});

describe('a number that a formula or an assertion of the same part reads belongs to that, whether or not anything reads the formula', () => {
  // c promises `y <= u` and `u < 2.0`, and d.y, which is 3.0, is to be c.y: with that number there is no such S.
  const asked = (more: string, y = '3.0'): string => `part def C { attribute y : Real = ${y}; attribute u : Real; ${more} } part def S { part c : C; part d : C; assert constraint { c.y == d.y } }
    ${requirement('r', 'C', need('x.u < 2.0'), need('x.y <= x.u'))} satisfy r by S::c; ${requirement('Top', 'S', need('x.d.u <= 4.0'))} satisfy Top by S;`;
  it.each([
    ['a formula nothing reads', 'attribute q : Real = 1.0 / y;'],
    ['one that does not divide', 'attribute q : Real = y + 1.0;'],
    ['a formula of two steps', 'attribute q : Real = y + 1.0; attribute w : Real = q + 1.0;'],
    ['a formula that is read', 'attribute q : Real = y + 1.0; assert constraint { q >= 0.0 }'],
    ['an assertion', 'assert constraint { y >= 0.0 }'],
    ['a formula that is not read here', 'attribute q : Real = NumericalFunctions::max(y, 1.0);'],
    ['an assertion that is not', 'assert constraint { NumericalFunctions::max(y, 1.0) >= 0.0 }'],
  ])('so an answer without it is withheld, and names it: %s', async (_name, more) => {
    const model = await load(asked(more));
    const [r] = (await refinementReport(model)).groups;
    const [t] = (await faultTreeReport(model)).groups;
    expect([r!.outcome, t!.outcome]).toEqual(['inconclusive', 'inconclusive']);
    const isUnread = more.startsWith('assert') && more.includes('max(');
    expect(r!.obligations.map((o) => o.detail).join(' ')).toMatch(isUnread ? /NumericalFunctions::max\(y, 1\.0\) >= 0\.0/ : /y == 3/);
    // One that leaves room for a counterexample is in nobody's way, if it is read: else whether it does is not known.
    expect(await answers(asked(more, '1.0'))).toEqual(isUnread ? ['inconclusive', 'inconclusive'] : ['not-refined', 'top-event-open']);
  });
  it('and one that none reads is of this design alone', async () => {
    expect(await answers(asked(''))).toEqual(['not-refined', 'top-event-open']);
    // Nor is it another part's formula that makes it one.
    expect(await answers(asked('').replace('part d : C;', 'part d : C; part e { attribute q : Real = d.y + 1.0; }'))).toEqual(['not-refined', 'top-event-open']);
  });
});
