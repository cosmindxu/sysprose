/** A set of requirements is asked with all that each of them says, once, and with the limits they state. */
import { describe, expect, it } from 'vitest';
import { boundsReport, consistencyReport } from '../../src/api/verification';
import { loadModelText } from '../../src/text/load';

const load = async (body: string) => (await loadModelText(`package P { private import ScalarValues::*; part def E { attribute m : Real; attribute n : Real; } ${body} }`)).model!;
const LOW = 'requirement low { subject e : E; require constraint { e.m <= 4.0 } }';
const CAP = 'requirement def Cap { attribute x : Real; require constraint { x <= 4.0 } }';
const HIGH = 'requirement high { subject e : E; require constraint { e.m >= 6.0 } }';

/** What is said of the requirements on an `E`, and how many there are. */
async function onE(body: string, withValues = false) {
  const g = (await consistencyReport(await load(body), { withValues })).groups.find((x) => x.subject?.typeQualifiedName === 'P::E')!;
  return { outcome: g.outcome, of: g.requirements.map((r) => r.qualifiedName.replace('P::', '')), core: g.core.map((m) => m.requirement?.qualifiedName.replace('P::', '')) };
}
const most = async (body: string, freeAll = false, free: string[] = [], measure = 'P::E::m') =>
  (await boundsReport(await load(body), { measure, sense: 'max', withRequirements: true, freeAll, free })).bounds.map((b) => [b.outcome, b.value])[0];

describe('a requirement in another', () => {
  const inner = 'requirement outer { subject e : E; requirement inner { require constraint { e.m >= 6.0 } } }';
  it('is part of that one, and in conflict where that one is', async () => {
    expect(await onE(`${inner} ${LOW}`)).toEqual({ outcome: 'inconsistent', of: ['outer', 'low'], core: expect.arrayContaining(['outer', 'low']) });
  }, 60_000);
  it('two levels down, by a definition, and in a definition', async () => {
    expect((await onE(`requirement outer { subject e : E; requirement mid { requirement inner { require constraint { e.m >= 6.0 } } } } ${LOW}`)).outcome).toBe('inconsistent');
    expect((await onE(`${CAP} requirement outer { subject e : E; requirement inner : Cap { attribute :>> x = e.m; } } ${HIGH}`)).outcome).toBe('inconsistent');
    expect((await onE(`requirement def D { subject e : E; requirement inner { require constraint { e.m >= 6.0 } } } requirement d : D; ${LOW}`)).outcome).toBe('inconsistent');
  }, 60_000);
  it('stands under what the outer one assumes, and under its own assumption', async () => {
    const under = (outer: string, own: string): string => `requirement outer { subject e : E; ${outer} requirement inner { ${own} require constraint { e.m >= 6.0 } } } ${LOW} requirement n { subject e : E; require constraint { e.n <= 0.0 } }`;
    // Met by an n of 0, where nothing is asked of m: no conflict, and nothing says it is ever asked.
    expect((await onE(under('assume constraint { e.n >= 1.0 }', ''))).outcome).toBe('inconclusive');
    expect((await onE(under('', 'assume constraint { e.n >= 1.0 }'))).outcome).not.toBe('inconsistent');
    expect((await onE(under('assume constraint { e.n <= 0.0 }', ''))).outcome).toBe('inconsistent');
    expect((await onE(under('', 'assume constraint { e.n <= 0.0 }'))).outcome).toBe('inconsistent');
  }, 60_000);
  it('of another subject is asked of that one, and the outer set is not called consistent', async () => {
    const other = 'part def W { part e : E; } requirement outer { subject w : W; requirement inner { subject e : E = w.e; require constraint { e.m >= 6.0 } } }';
    const { groups } = await consistencyReport(await load(`${other} ${LOW}`), {});
    expect(groups.find((g) => g.subject?.typeQualifiedName === 'P::W')?.outcome).toBe('inconclusive');
  }, 60_000);
  it('ends a value in `bounds --with-requirements`, and only where the outer assumption holds', async () => {
    const nested = (assumed: string): string => `requirement outer { subject e : E; ${assumed} requirement inner { require constraint { e.m <= 4.0 } } }`;
    expect(await most(nested(''))).toEqual(['optimum', 4]);
    expect((await most(nested('assume constraint { e.n >= 1.0 }')))![0]).not.toBe('optimum');
  }, 60_000);
});

describe('requirements that contradict each other', () => {
  const both = 'requirement a { subject e : E; require constraint { e.n >= 5.0 } } requirement b { subject e : E; require constraint { e.n <= 3.0 } }';
  it('leave no end to another value of the same part, and one to a value of another', async () => {
    expect((await most(`${both} requirement c { subject e : E; require constraint { e.m <= 4.0 } }`))![0]).toBe('vacuous');
    const other = 'part def F { attribute n : Real; } requirement a { subject e : F; require constraint { e.n >= 5.0 } } requirement b { subject e : F; require constraint { e.n <= 3.0 } }';
    expect(await most(`${other} requirement c { subject e : E; require constraint { e.m <= 4.0 } }`)).toEqual(['optimum', 4]);
  }, 60_000);
});

describe('a requirement on another value that a relation not read concerns', () => {
  const W = 'private import NumericalFunctions::sum; part def W { attribute w : Real; assert constraint { w >= 5.5 } } part def G { attribute m : Real; attribute n : Real; part ws : W[3]; assert constraint { sum(ws.w) + n <= 5.5 } }';
  it('leaves open whether there is such a part, so the other value has no end', async () => {
    const r = await most(`${W} requirement c { subject e : G; require constraint { e.m <= 4.0 } } requirement d { subject e : G; require constraint { e.n > 7.0 } }`, false, [], 'P::G::m');
    expect(r![0]).toBe('inconclusive');
    const itself = await most(`${W} requirement c { subject e : G; require constraint { e.m <= 4.0 } } requirement d { subject e : G; require constraint { sum(e.ws.w) <= 4.0 } }`, false, [], 'P::G::m');
    expect(itself![0]).toBe('inconclusive');
    expect(await most(`${W} requirement c { subject e : G; require constraint { e.m <= 4.0 } }`, false, [], 'P::G::m')).toEqual(['optimum', 4]);
  }, 60_000);
});

describe('a definition with no subject', () => {
  it('says what it says in the requirement that has one', async () => {
    expect(await onE(`${CAP} requirement low : Cap { subject e : E; attribute :>> x = e.m; } ${HIGH}`)).toMatchObject({ outcome: 'inconsistent', core: expect.arrayContaining(['low', 'high']) });
    expect(await most(`${CAP} requirement low : Cap { subject e : E; attribute :>> x = e.m; }`)).toEqual(['optimum', 4]);
  }, 60_000);
  it('with its own limit in each', async () => {
    const def = 'requirement def Cap { attribute x : Real; attribute top : Real; require constraint { x <= top } }';
    const cap = (n: string, top: string): string => `requirement ${n} : Cap { subject e : E; attribute :>> x = e.m; attribute :>> top = ${top}; }`;
    expect((await onE(`${def} ${cap('a', '4.0')} ${cap('b', '9.0')} ${HIGH}`)).core).toEqual(expect.arrayContaining(['a', 'high']));
    expect((await onE(`${def} ${cap('a', '7.0')} ${cap('b', '9.0')} ${HIGH}`)).outcome).toBe('consistent');
  }, 60_000);
});

describe('a definition is asked by the requirements that are of it', () => {
  const D = (more = ''): string => `requirement def D { subject e : E; attribute top : Real default = 4.0; ${more} require constraint { e.m <= top } }`;
  const FLOOR = 'requirement floor { subject e : E; require constraint { e.m >= 5.0 } }';
  // `default = 4.0` holds of what gives no other value (KerML 7.4.11), and of `D` itself nothing is asked.
  it.each([
    ['its limit given by a usage', `${D()} requirement r : D { attribute :>> top = 6.0; }`, ['r', 'floor'], 6],
    ['abstract', `abstract ${D()} requirement r : D { attribute :>> top = 6.0; }`, ['r', 'floor'], 6],
    ['given by a special of it', `${D()} requirement def D2 :> D { attribute :>> top default = 7.0; } requirement r : D2;`, ['r', 'floor'], 7],
    ['given by a special that nobody uses', `${D()} requirement def D2 :> D { attribute :>> top default = 7.0; }`, ['D2', 'floor'], 7],
    ['by one in another', `${D().replace('subject e', 'subject x').replace('e.m', 'x.m')} requirement r { subject e : E; requirement q : D { subject x = e; attribute :>> top = 6.0; } }`, ['r', 'floor'], 6],
    ['in a requirement of it', `requirement def D { subject e : E; attribute top : Real default = 4.0; requirement q { require constraint { e.m <= top } } } requirement r : D { attribute :>> top = 6.0; }`, ['r', 'floor'], 6],
    ['a clause that is redefined', 'requirement def D { subject e : E; require constraint k { e.m <= 4.0 } require constraint { e.n <= 4.0 } } requirement r : D { require constraint :>> k { e.m <= 9.0 } }', ['r', 'floor'], 9],
  ])('%s', async (_, text, of, top) => {
    expect(await onE(`${text} ${FLOOR}`)).toMatchObject({ outcome: 'consistent', of });
    expect(await most(`${text} ${FLOOR}`)).toEqual(['optimum', top]);
  }, 60_000);
  it('with the assumption it gives', async () => {
    const of = (least: string): string => `requirement def D { subject e : E; attribute least : Real default = 1.0; assume constraint { e.n >= least } require constraint { e.m <= 3.0 } } requirement r : D { ${least} } ${FLOOR} requirement n { subject e : E; require constraint { e.n == 2.0 } }`;
    expect((await onE(of('attribute :>> least = 9.0;'))).outcome).not.toBe('inconsistent');
    expect((await onE(of(''))).outcome).toBe('inconsistent');
  }, 60_000);
  it('and asks all it says of each that gives nothing else', async () => {
    expect(await onE(`${D()} ${FLOOR}`)).toMatchObject({ outcome: 'inconsistent', of: ['D', 'floor'] });
    expect(await onE(`${D()} requirement r : D; ${FLOOR}`)).toMatchObject({ outcome: 'inconsistent', of: ['r', 'floor'] });
    expect((await onE(`${D()} requirement r : D { attribute :>> top = 6.0; } requirement s : D; ${FLOOR}`)).core).toContain('s');
    expect((await onE(`${D()} requirement r : D { require constraint { e.n >= 1.0 } } ${FLOOR}`)).outcome).toBe('inconsistent');
    expect((await onE(`${D()} requirement def B { subject e : E; require constraint { e.n <= 1.0 } } requirement r : B, D; ${FLOOR}`)).outcome).toBe('inconsistent');
  }, 60_000);
  it('of a special subject, where nothing is asked of the general one', async () => {
    const { groups } = await consistencyReport(await load(`${D()} part def F :> E; requirement r : D { subject f : F; attribute :>> top = 4.5; } ${FLOOR}`), {});
    expect(Object.fromEntries(groups.map((g) => [g.subject?.typeQualifiedName, g.outcome]))).toEqual({ 'P::E': 'consistent', 'P::F': 'inconsistent' });
  }, 60_000);
  // The subject it takes the place of is no type of it: `subject :>> e : F;` is an F.
  it.each(['subject f : F;', 'subject :>> e : F;', 'subject f : F :>> e;', 'subject f :>> e : F;'])('of a special subject, written `%s`', async (subject) => {
    const of = `part def F :> E { attribute c : Real; attribute :>> m = c + 1.0; } requirement def L { subject e : E; require constraint { e.m >= 6.0 } } requirement def L2 :> L { ${subject} } requirement low { subject f : F; require constraint { f.m <= 4.0 } }`;
    const { groups } = await consistencyReport(await load(of), {});
    expect(groups.map((g) => [g.subject?.typeQualifiedName, g.outcome, g.requirements.length])).toEqual([['P::F', 'inconsistent', 2]]);
    expect((await most(`${of} part one : F;`, false, [], 'P::one::m'))![0]).toBe('vacuous');
  }, 60_000);
  it('of its own subject, written again with no type', async () => {
    expect(await onE(`requirement def L { subject e : E; require constraint { e.m >= 6.0 } } requirement def L2 :> L { subject :>> e; } ${LOW}`)).toMatchObject({ outcome: 'inconsistent', of: ['L2', 'low'] });
  }, 60_000);
});

describe('a limit with a structure stands as one without', () => {
  const FLOOR = 'requirement floor { subject e : E; require constraint { e.m >= 5.0 } }';
  const asks = (lims: string, body = 'attribute l : Lims; require constraint { e.m <= l.max }'): string => `${lims} requirement r { subject e : E; ${body} } ${FLOOR}`;
  it.each([
    ['stated', asks('attribute def Lims { attribute max : Real = 3.0; }')],
    ['by default', asks('attribute def Lims { attribute max : Real default = 3.0; }')],
    ['worked out', asks('attribute def Lims { attribute half : Real = 1.5; attribute max : Real = half * 2.0; }')],
    ['one level down', asks('attribute def In { attribute max : Real = 3.0; } attribute def Lims { attribute i : In; }', 'attribute l : Lims; require constraint { e.m <= l.i.max }')],
    ['in a special of it', asks('attribute def Any { attribute max : Real default = 9.0; } attribute def Lims :> Any { attribute :>> max = 3.0; }')],
  ])('%s by its definition', async (_, text) => {
    expect((await onE(text)).outcome).toBe('inconsistent');
    expect((await onE(text.replaceAll('3.0', '8.0').replaceAll('1.5', '4.0'))).outcome).toBe('consistent');
    expect(await most(text.replace(FLOOR, ''), true)).toEqual(['optimum', 3]);
  }, 60_000);
  it('while a part that has one gives it up', async () => {
    const lims = (value: string): string => `attribute def Lims { attribute max : Real ${value}; } part def G { attribute g : Lims; }`;
    const onG = async (body: string): Promise<string> => (await consistencyReport(await load(body), {})).groups.map((g) => g.outcome).join();
    const high = 'requirement high { subject e : G; require constraint { e.g.max >= 5.0 } }';
    for (const value of ['= 3.0', 'default = 3.0']) {
      expect(await onG(`${lims(value)} ${high}`), value).toBe('consistent');
      expect(await onG(`${lims(value)} ${high} requirement r { subject e : G; attribute l : Lims; require constraint { e.g.max <= l.max } }`), value).toBe('inconsistent');
    }
    expect(await most(`${lims('= 3.0')} requirement r { subject e : G; attribute l : Lims; require constraint { e.g.max <= l.max * 2.0 } }`, true, [], 'P::G::g::max')).toEqual(['optimum', 6]);
  }, 60_000);
});

describe('a limit a requirement states stands, and a number of the design does not', () => {
  const limits = (top: string, floor: string): string => `requirement a { subject e : E; attribute top : Real ${top}; require constraint { e.m <= top } } requirement b { subject e : E; attribute floor : Real ${floor}; require constraint { e.m >= floor } }`;
  it('in `consistency`: stated, by default, worked out of it, and as a constant of a package', async () => {
    expect((await onE(limits('= 4.0', '= 6.0'))).outcome).toBe('inconsistent');
    expect((await onE(limits('default = 4.0', '= 2.0 * 3.0'))).outcome).toBe('inconsistent');
    expect((await onE(limits('= 7.0', '= 6.0'))).outcome).toBe('consistent');
    expect((await onE(`attribute least : Real = 6.0; ${limits('= 4.0', '= least')}`)).outcome).toBe('inconsistent');
  }, 60_000);
  it('while what a part or its definition states is released, unless the values are asked for', async () => {
    const design = `part def F :> E { attribute :>> m = 9.0; } part p : E { attribute :>> m = 9.0; } ${LOW} satisfy low by p;`;
    const of = async (withValues: boolean) => (await consistencyReport(await load(design), { withValues })).groups.map((g) => g.outcome);
    expect(await of(false)).not.toContain('inconsistent');
    expect(await of(true)).toContain('inconsistent');
  }, 60_000);
  it('in `bounds --free all`, and is released where it is named', async () => {
    const body = 'requirement a { subject e : E; attribute top : Real = 4.0; require constraint { e.m <= top } }';
    expect(await most(body, true)).toEqual(['optimum', 4]);
    expect((await most(body, false, ['P::a::top']))![0]).toBe('unbounded');
  }, 60_000);
});

describe('a limit written inside a requirement is no value of the design, wherever in it', () => {
  it.each([
    ['in its clause', 'requirement top { subject e : E; require constraint c { attribute most : Real = 5.0; e.m <= most } }'],
    ['in the clause of its definition', 'requirement def D { subject e : E; require constraint c { attribute most : Real = 5.0; e.m <= most } } requirement top : D;'],
    ['in an item it speaks of', 'item def Spec { attribute most : Real; } requirement top { subject e : E; item spec : Spec { attribute :>> most = 5.0; } require constraint { e.m <= spec.most } }'],
    ['in a part it speaks of', 'part def Doc { attribute most : Real; } requirement top { subject e : E; part paper : Doc { attribute :>> most = 5.0; } require constraint { e.m <= paper.most } }'],
    ['in a port it speaks of', 'port def Doc { attribute most : Real; } requirement top { subject e : E; port paper : Doc { attribute :>> most = 5.0; } require constraint { e.m <= paper.most } }'],
    ['in an action it speaks of', 'action def Doc { attribute most : Real; } requirement top { subject e : E; action paper : Doc { attribute :>> most = 5.0; } require constraint { e.m <= paper.most } }'],
    ['in a state it speaks of', 'state def Doc { attribute most : Real; } requirement top { subject e : E; state paper : Doc { attribute :>> most = 5.0; } require constraint { e.m <= paper.most } }'],
    ['in an occurrence it speaks of', 'occurrence def Doc { attribute most : Real; } requirement top { subject e : E; occurrence paper : Doc { attribute :>> most = 5.0; } require constraint { e.m <= paper.most } }'],
    ['in an item of a part it speaks of', 'item def Spec { attribute most : Real; } part def Doc { item spec : Spec; } requirement top { subject e : E; part paper : Doc { item :>> spec { attribute :>> most = 5.0; } } require constraint { e.m <= paper.spec.most } }'],
  ])('%s', async (_, top) => {
    const low = 'requirement low { subject e : E; require constraint { e.m >= 6.0 } }';
    expect((await onE(`${top} ${low}`)).outcome).toBe('inconsistent');
    expect((await onE(`${top} ${low.replace('6.0', '4.0')}`)).outcome).toBe('consistent');
  });
  it('and what its subject is given is one still', async () => {
    expect((await onE('requirement top { subject e : E { attribute :>> m = 5.0; } require constraint { e.m <= 4.0 } }')).outcome).toBe('consistent');
  });
});

describe('a definition is asked, whatever is said beside it', () => {
  const G = 'requirement def G { subject e : E; require constraint { e.m <= 4.0 } } requirement hi { subject e : E; require constraint { e.m >= 6.0 } }';
  it.each([
    ['by one whose subject gives its value and no type', 'part tank : E; requirement g : G { subject e = tank; }'],
    ['by one whose subject has another name as well', 'part tank : E; requirement g : G { subject t = tank; }'],
    ['where only an abstract one is of it', 'abstract requirement def A :> G;'],
    ['through an abstract one', 'abstract requirement def A :> G; requirement g : A;'],
  ])('%s', async (_, beside) => {
    expect((await onE(`${G} ${beside}`)).outcome).toBe('inconsistent');
  });
});

describe('a set with a requirement about one named thing', () => {
  const HI = 'part tank : E; requirement hi { subject e : E; require constraint { e.m >= 6.0 } }';
  const G = 'requirement def G { subject e : E; attribute top : Real default = 4.0; require constraint { e.m <= top } }';
  it.each([
    ['of a definition, with a limit that conflicts', `${G} requirement g : G { subject e = tank; attribute :>> top = 5.0; }`, 'inconsistent'],
    ['of a definition, with one that does not', `${G} requirement g : G { subject e = tank; attribute :>> top = 10.0; }`, 'consistent'],
    ['of none', 'requirement g { subject e : E = tank; require constraint { e.m <= 4.0 } }', 'inconsistent'],
  ])('is asked of that one with what is asked of all: %s', async (_, g, outcome) => {
    expect((await onE(`${HI} ${g}`)).outcome).toBe(outcome);
  });
});

describe('a relation that is not read, by what it is about', () => {
  const HI = 'requirement hi { subject e : T; require constraint { e.level >= 60.0 } }';
  const outcome = async (body: string): Promise<string> => {
    const g = (await consistencyReport(await load(`${body} ${HI}`))).groups.find((x) => x.subject?.typeQualifiedName === 'P::T')!;
    return g.outcome;
  };
  it.each([
    ['a constraint of the part that it calls', 'part def T { attribute level : Real; attribute lim : Real; constraint def Fits { in q : Real; q + level <= 4.0 and q >= 0.0 } assert constraint { Fits(lim) } }'],
    ['a parameter given by its place in a special', 'constraint def Limit { in m : Real; m <= 4.0 } part def T { attribute level : Real; constraint def LL :> Limit { in k = level; } assert constraint c : LL; }'],
  ])('leaves the set undecided: %s', async (_, body) => {
    expect(await outcome(body)).not.toBe('consistent');
  });
  it('and one about another part leaves it told', async () => {
    expect(await outcome('constraint def Fits { in q : Real; q <= 4.0 and q >= 0.0 } part def T { attribute level : Real; } part def O { attribute o : Real; assert constraint { Fits(o) } }')).toBe('consistent');
  });
});

describe('a limit given back to what the first definition had', () => {
  const DEFS = 'abstract requirement def A { subject e : E; attribute top : Real default = 5.0; require constraint { e.m <= top } } requirement def B :> A { attribute :>> top default = 2.0; }';
  const LOW = 'requirement low { subject e : E; require constraint { e.m >= 4.0 } }';
  it.each([
    ['the first definition has', '5.0', 'consistent'],
    ['neither has', '6.0', 'consistent'],
    ['conflicts', '3.0', 'inconsistent'],
  ])('is the one the requirement gives, where it is what %s', async (_, top, outcome) => {
    expect((await onE(`${DEFS} requirement r : B { attribute :>> top = ${top}; } ${LOW}`)).outcome).toBe(outcome);
  });
  it('and that of the nearest where it gives none', async () => {
    expect((await onE(`${DEFS} requirement r : B; ${LOW}`)).outcome).toBe('inconsistent');
  });
});
