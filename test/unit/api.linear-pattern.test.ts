import { describe, expect, it } from 'vitest';
import { linearPattern, QueryRefused } from '@api/linear-pattern';
import { evaluateQuery } from '@api/query';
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
});
