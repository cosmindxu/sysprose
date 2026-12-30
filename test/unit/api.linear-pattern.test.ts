import { describe, expect, it } from 'vitest';
import { linearPattern, QueryRefused } from '@api/linear-pattern';
import { evaluateQuery, type Constraint, type Query } from '@api/query';
import { Model } from '@core/index';

const matches = (pattern: string, text: string): boolean => linearPattern(pattern).test(text, () => {});

describe('a pattern of a query', () => {
  it('matches what the RegExp of the language matches', () => {
    const texts = ['', 'a', 'b', 'ab', 'aab', 'abab', 'a-b', 'xaby', 'a b', '{1}', 'a{2', ']', '.', 'A1', '\n', 'é', 'aaaa'];
    const patterns = [
      '', 'a', '^a', 'a$', '^$', 'a|b', '(a|b)+$', '(?:ab)*c?', '(?<n>a)b', '[^a]', '[a-c]{2}', '[]', '[^]', '[\\]]', '\\w+\\b', '\\Bb', 'a{2}', 'a{2,}', 'a{1,2}?b', 'a{2', '{', '}', ']',
      '\\d', '\\.', '\\x61', '\\u0062', '.', 'a*?b', '(a*)*$', '(a|)+b', '((a)|(b)){2}', '^(?:a|ab)(?:c|bcd)?$', '\\s', '^[A-Z]\\d$', 'a{0}b',
    ];
    for (const p of patterns) for (const t of texts) expect(matches(p, t), `${p} on ${JSON.stringify(t)}`).toBe(new RegExp(p).test(t));
  });

  it('takes a time that grows with the text and not with the ways to read it', () => {
    for (const p of ['(a|a)*b', '(a+)+b', '(a|aa)+b', '.*.*.*.*.*.*b', '(\\w|[a-z])*-']) {
      const steps = (n: number): number => {
        let sum = 0;
        linearPattern(p).test('a'.repeat(n), (s) => void (sum += s));
        return sum;
      };
      expect(steps(20_000) / steps(10_000), p).toBeLessThan(2.2);
    }
  });

  it('matches what the RegExp of the language matches where a part of it is empty', () => {
    const parts = ['()', '(|)', '(a{0})', '(?:)', '(a|)', '(|a|)', '(^)', '(\\b)', '(\\b|\\B)', '((){1,})', '(()*)', '(a?)', '(^|a)', '(a|a)'];
    const times = ['', '{0}', '{2}', '{0,2}', '{2,}', '*', '+', '?'];
    for (const p of parts) for (const m of times) for (const n of times) for (const q of [`(${p}${m})${n}`, `^(${p}${m})${n}b$`, `a(${p}${m})${n}b`]) {
      for (const t of ['', 'a', 'b', 'ab', 'aab', ' b']) expect(matches(q, t), `${q} on ${JSON.stringify(t)}`).toBe(new RegExp(q).test(t));
    }
  });

  it('tells of all its work, and has little of it where the parts are small', () => {
    const many = (n: number, p: string): string => Array.from({ length: n }, () => p).join('|');
    for (const p of ['((((){5000}){5000}){5000}){5000}', '(((a{0}){5000}){5000}){5000}', '((|){0,5000}){5000}', '(((){0,5000}){0,5000}){0,5000}', `(${many(400, '')}){4900}b`, `((${many(200, 'a()')}){5}){2}`, '(((){1,}){70}){70}', '((^){60}){60}']) {
      let told = 0;
      const start = performance.now();
      linearPattern(p, (s) => void (told += s)).test('aaaaaaaa', (s) => void (told += s));
      expect(told, p.slice(0, 40)).toBeGreaterThan(p.length);
      expect(told, p.slice(0, 40)).toBeLessThan(400_000);
      expect(performance.now() - start, p.slice(0, 40)).toBeLessThan(1000);
    }
  });

  it.each(['(', '(?=a)', '(?<!a)b', '(a)\\1', '(a{1000}){1000}', 'a{99999}'])('is refused with a reason where it is not followed: %s', (p) => {
    expect(() => linearPattern(p)).toThrow(QueryRefused);
  });
});

describe('a query', () => {
  const model = new Model();
  for (let i = 0; i < 50; i++) model.create('PartUsage', { declaredName: `p${i}` });
  const leaf = { property: 'name', operator: 'matches', value: '(?=p)' } as const;

  it('is refused, and not answered with everything, where a `not` holds a pattern or an operator that is not understood', () => {
    expect(() => evaluateQuery(model, { constraint: { kind: 'not', operands: [leaf] } })).toThrow(QueryRefused);
    expect(() => evaluateQuery(model, { constraint: { kind: 'not', operands: [{ ...leaf, operator: 'like' as 'matches' }] } })).toThrow(/"like"/);
    expect(evaluateQuery(model, { constraint: { ...leaf, value: '^p1' } }).total).toBe(11);
  });

  it('is refused where it takes too much work', () => {
    const operands = Array.from({ length: 120_000 }, () => ({ property: 'name', operator: '=', value: 'z' }) as const);
    expect(() => evaluateQuery(model, { constraint: { kind: 'or', operands } })).toThrow(/too much work/);
  });

  it('is refused where any other part of it does, and answered where none does', () => {
    const many = new Model();
    for (let i = 0; i < 2000; i++) many.create('PartUsage', { declaredName: `p${i}` });
    const some = <T>(n: number, one: T): T[] => Array.from({ length: n }, () => one);
    const large: Query[] = [
      { constraint: { kind: 'or', operands: some(55_000, { kind: 'or', operands: [] } as Constraint) } },
      { constraint: { property: 'name', operator: 'in', value: some(55_000, 'z') } },
      { select: some(2_500, 'name') },
      { orderBy: some(55_000, { property: '@type' }) },
    ];
    for (const q of large) expect(() => evaluateQuery(many, q), Object.keys(q)[0]).toThrow(/too much work/);
    expect(evaluateQuery(model, { select: ['name', '@type'], orderBy: [{ property: '@type' }, { property: 'name' }] }).total).toBe(50);
  });
});
