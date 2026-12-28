/**
 * A requirement derived from another is of any part of its subject's type: two parts of it with one value by default are still two.
 * `part w1 : W; part w2 : W;` with `attribute m : Real default = 1.0;` in W may weigh 4 and 0.
 */
import { describe, expect, it, vi } from 'vitest';
import { refinementReport } from '../../src/api/verification';
import { load, need, requirement } from '../support/asked-of-systems';

// Each test asks a solver many questions; a loaded machine takes longer than the usual 5 s.
vi.setConfig({ testTimeout: 60_000 });

const CAR = 'part def Car { part w1 : W; part w2 : W; }';
const wheel = (value: string): string => `part def W { attribute m : Real${value}; }`;
const BOTH = need('c.w1.m >= 0.0 and c.w2.m >= 0.0');
const of = (name: string, type: string, ...clauses: string[]): string => requirement(name, type, ...clauses).replace('subject x', 'subject c');
const TOP = of('Top', 'Car', need('c.w1.m <= 2.0 and c.w2.m <= 2.0'));
const sum = (type = 'Car'): string => of('Low', type, BOTH, need('c.w1.m + c.w2.m <= 4.0'));

async function outcome(body: string, via: 'derive' | 'refine' = 'derive'): Promise<string> {
  const { groups } = await refinementReport(await load(body), { via });
  return groups.map((g) => g.outcome).join(' ');
}

describe('two parts of one type in a derived requirement', () => {
  // A value of theirs is no promise, and no counterexample is one of a car with these: neither is claimed.
  for (const [name, value, two] of [['no value', '', 'not-refined'], ['a default', ' default = 1.0', 'inconclusive'], ['a value', ' = 1.0', 'inconclusive'], ['an initial value', ' := 1.0', 'inconclusive']] as const)
    it(`are two with ${name} in their type`, async () => {
      expect(await outcome(`${wheel(value)} ${CAR} ${TOP} ${sum()} derive requirement Low from Top;`)).toBe(two);
      expect(await outcome(`${wheel(value)} ${CAR} ${TOP} ${sum()} refine requirement Top by Low;`, 'refine')).toBe(two);
      expect(await outcome(`${wheel(value)} ${CAR} ${TOP} ${of('Low', 'Car', BOTH, need('c.w1.m + c.w2.m <= 2.0'))} derive requirement Low from Top;`)).toBe('refined');
    });

  it('are those of a car of a special kind too', async () => {
    const special = `${wheel(' default = 1.0')} ${CAR} part def Van :> Car { part w3 : W; }`;
    expect(await outcome(`${special} ${TOP} ${sum('Van')} derive requirement Low from Top;`)).not.toBe('refined');
  });

  it('are two where the first alone is promised something', async () => {
    const only = of('Low', 'Car', need('c.w1.m <= 2.0'));
    expect(await outcome(`${wheel('')} ${CAR} ${TOP} ${only} derive requirement Low from Top;`)).toBe('not-refined');
    expect(await outcome(`${wheel(' default = 1.0')} ${CAR} ${TOP} ${only} derive requirement Low from Top;`)).toBe('inconclusive');
    expect(await outcome(`${wheel(' default = 1.0')} ${CAR} ${TOP} ${only} ${of('Low2', 'Car', need('c.w2.m <= 1.0'))} derive requirement Low from Top; derive requirement Low2 from Top;`)).toBe('refined');
  });

  it('are one where they are bound to each other', async () => {
    const bound = 'part def Car { part w1 : W; part w2 : W; bind w1.m = w2.m; }';
    expect(await outcome(`${wheel(' default = 1.0')} ${bound} ${TOP} ${sum()} derive requirement Low from Top;`)).toBe('refined');
  });

  it('assume nothing of each other', async () => {
    const parent = of('Top', 'Car', 'assume constraint { c.w1.m <= 2.0 }', need('c.w1.m <= 3.0'));
    const child = of('Low', 'Car', 'assume constraint { c.w2.m <= 2.0 }', need('c.w1.m <= 3.0'));
    expect(await outcome(`${wheel('')} ${CAR} ${parent} ${child} derive requirement Low from Top;`)).toBe('not-refined');
    expect(await outcome(`${wheel(' default = 1.0')} ${CAR} ${parent} ${child} derive requirement Low from Top;`)).toBe('inconclusive');
  });
});

describe('one of several parts in a derived requirement', () => {
  const W = wheel('');
  const cars = 'part def Car { part ws : W[2]; part w1 : W[1] :> ws; part w2 : W :> ws; }';
  const from = (parts: string, top: string, low: string, assumed = ''): Promise<string> =>
    outcome(`${W} ${parts} ${of('Top', 'Car', ...(assumed === '' ? [] : [`assume constraint { ${assumed} }`]), need(top))} ${of('Low', 'Car', need(low))} derive requirement Low from Top;`);
  it('is what is said of each', async () => {
    expect(await from(cars, 'c.w1.m <= 3.0', 'c.ws.m <= 2.0')).toBe('refined');
    expect(await from(cars, 'c.w1.m <= 1.0', 'c.ws.m <= 2.0')).toBe('not-refined');
    expect(await from(cars, 'c.w1.m <= 3.0', 'c.w2.m >= 0.0', 'c.ws.m <= 2.0')).toBe('refined');
  });
  it('says nothing of the others, unless it may be all', async () => {
    expect(await from(cars, 'c.w2.m <= 3.0', 'c.w1.m <= 2.0')).toBe('inconclusive');
    expect(await from(cars, 'c.w1.m <= 3.0', 'c.w2.m <= 2.0')).toBe('inconclusive');
    expect(await from(cars.replace('w2 : W ', 'w2 : W[1] '), 'c.w1.m <= 3.0', 'c.w2.m <= 2.0')).toBe('not-refined');
  });
  it('is one variant, of each of which something is said', async () => {
    const vary = 'part def Car { variation part w : W { variant part a : W; variant part b : W; } }';
    expect(await from(vary, 'c.w.m <= 3.0', 'c.w.a.m <= 2.0 and c.w.b.m <= 2.0')).toBe('inconclusive');
    expect(await from(vary, 'c.w.a.m <= 3.0', 'c.w.m <= 2.0')).toBe('refined');
    expect(await from(vary, 'c.w.m <= 3.0', 'c.w.a.m <= 2.0')).toBe('not-refined');
  });
});
