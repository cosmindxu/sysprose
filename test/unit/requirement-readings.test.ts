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
