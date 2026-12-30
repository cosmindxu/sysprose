import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildSampleModel } from '@core/index';
import { SysmlApiServer } from '@api/index';
import { evaluateQuery } from '@api/query';
import { TEXT_ATTRIBUTES, TEXT_LIST_ATTRIBUTES } from '@api/request-schemas';
import { importModel } from '@persistence/io';

const P = '/projects/project-default';
const server = (): SysmlApiServer => new SysmlApiServer(buildSampleModel());
const create = (s: SysmlApiServer, element: Record<string, unknown>) => s.apiFetch('POST', `${P}/commits`, { changes: [{ operation: 'create', element: { '@type': 'PartUsage', identifier: 'x1', ...element } }] });
const reason = (body: unknown): string => JSON.stringify(body);

describe('a commit with a text field that holds no text', () => {
  const refs = { '@type': 'Dependency' };
  it.each<[string, Record<string, unknown>]>([
    ['name, a number', { declaredName: 5 }],
    ['name, an object', { declaredName: { a: 1 } }],
    ['name, a flag', { declaredName: true }],
    ['short name', { declaredShortName: 5 }],
    ['identifier', { identifier: 5 }],
    ['kind', { '@type': ['PartUsage'] }],
    ['ownerId', { ownerId: 5 }],
    ['owner', { owner: { '@id': 5 } }],
    ['source', { ...refs, source: [null] }],
    ['target', { ...refs, target: [{ '@id': 5 }] }],
    ['documentation', { '@type': 'Documentation', attrs: { body: 5 } }],
    ['multiplicity', { attrs: { multiplicity: 5 } }],
    ['a list of names', { attrs: { redefines: ['a', 5] } }],
    ['value, an object', { '@type': 'AttributeUsage', attrs: { value: { a: 1 } } }],
  ])('is refused with 400 and leaves the head alone: %s', (_, element) => {
    const s = server();
    const before = reason(s.apiFetch('GET', `${P}/branches`).body);
    const r = create(s, element);
    expect(r.status, reason(r.body)).toBe(400);
    expect(reason(s.apiFetch('GET', `${P}/branches`).body)).toBe(before);
    expect(s.apiFetch('GET', '/analytics/constraints').status).toBe(200);
  });

  it('is refused in an update as well', () => {
    const s = server();
    expect(create(s, { declaredName: 'a' }).status).toBe(201);
    const update = (element: Record<string, unknown>) => s.apiFetch('POST', `${P}/commits`, { changes: [{ operation: 'update', identifier: 'x1', element }] });
    for (const element of [{ declaredName: 5 }, { declaredShortName: {} }, { attrs: { typeRef: 5 } }]) expect(update(element).status, reason(element)).toBe(400);
    // `null` is JSON for "none": the name is taken off.
    expect(update({ declaredName: null, declaredShortName: null }).status).toBe(201);
    expect(s.apiFetch('GET', '/elements/x1').body).not.toHaveProperty('declaredName');
    expect(s.apiFetch('GET', '/analytics/constraints').status).toBe(200);
  });

  it('is no text in any model of this repository either: what the reader writes is what a commit may hold', () => {
    const texts = new Set<string>(TEXT_ATTRIBUTES);
    const lists = new Set<string>(TEXT_LIST_ATTRIBUTES);
    const dir = join(process.cwd(), 'examples');
    const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.sysml')).sort().slice(0, 12);
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      for (const el of importModel(readFileSync(join(dir, f), 'utf8'), 'sysml').model.all()) {
        for (const [k, v] of Object.entries(el.attrs)) {
          if (texts.has(k)) expect(typeof v, `${f} ${k}`).toBe('string');
          else if (lists.has(k)) expect((v as unknown[]).every((x) => typeof x === 'string'), `${f} ${k}`).toBe(true);
        }
      }
    }
  });
});

describe('a page, a mark or a scope that is none', () => {
  const commit = (s: SysmlApiServer): string => (s.apiFetch('GET', `${P}/commits`).body as Array<{ '@id': string }>)[0]!['@id'];

  it.each(['page[size]=abc', 'page[size]=-2', 'size=2.5', 'size=2abc', 'page[size]=', 'page[after]=nobody', 'after=', 'offset=-1', 'offset=x', 'limit=abc', 'limit=-1'])('is refused with 400 on every list: %s', (q) => {
    const s = server();
    for (const path of ['/projects', `${P}/elements`, `${P}/branches`, `${P}/tags`, `${P}/commits`, `${P}/queries`, `${P}/commits/${commit(s)}/elements`]) {
      const r = s.apiFetch('GET', `${path}?${q}`);
      expect(r.status, path).toBe(400);
      expect(reason(r.body)).toContain('error');
    }
  });

  it.each<[string, unknown]>([
    ['size', { page: { size: -2 } }],
    ['size, a word', { page: { size: 'abc' } }],
    ['limit', { page: { limit: 1.5 } }],
    ['offset', { page: { offset: -1 } }],
    ['mark', { page: { size: 2, after: 'nobody' } }],
    ['scope', { scopeOwnerId: 'nobody' }],
    ['scope, a number', { scopeOwnerId: 5 }],
    ['order', { orderBy: [null] }],
    ['selection', { select: 'name' }],
    ['condition', { constraint: { operator: 'not', constraint: [null] } }],
  ])('is refused with 400 in a query, asked at once or stored: %s', (_, query) => {
    const s = server();
    expect(s.apiFetch('POST', '/queries', query).status).toBe(400);
    expect(s.apiFetch('POST', `${P}/commits/${commit(s)}/query-results`, query).status).toBe(400);
    const stored = s.apiFetch('POST', `${P}/queries`, { query }).body as { '@id': string };
    expect(s.apiFetch('GET', `${P}/queries/${stored['@id']}/results`).status).toBe(400);
  });

  it('is told apart from one that is there', () => {
    const s = server();
    const all = s.apiFetch('GET', `${P}/elements`).body as { total: number; elements: Array<{ '@id': string }> };
    const first = s.apiFetch('GET', `${P}/elements?page[size]=2`).body as { nextCursor: string; elements: unknown[] };
    expect(first.elements).toHaveLength(2);
    expect((s.apiFetch('GET', `${P}/elements?page[size]=2&page[after]=${first.nextCursor}`).body as typeof all).elements[0]).toEqual(all.elements[2]);
    // The last element is a mark too: nothing comes after it.
    const end = s.apiFetch('GET', `${P}/elements?page[after]=${all.elements.at(-1)!['@id']}`);
    expect([end.status, (end.body as typeof all).elements.length]).toEqual([200, 0]);
    expect((s.apiFetch('GET', `${P}/elements?limit=0`).body as typeof all).elements).toHaveLength(0);
    expect((s.apiFetch('POST', '/queries', { scopeOwnerId: all.elements[0]!['@id'] }).body as { total: number }).total).toBeGreaterThan(0);
  });
});

describe('a body nested very deep', () => {
  const deep = (n: number): unknown => {
    let c: unknown = { property: 'name', operator: 'exists' };
    for (let i = 0; i < n; i++) c = { operator: 'not', constraint: [c] };
    return c;
  };

  it('is answered with 400 wherever it is sent', () => {
    const s = server();
    const constraint = deep(20_000);
    for (const path of ['/queries', `${P}/queries`, '/projects', `${P}/commits`, `${P}/merge`]) expect(s.apiFetch('POST', path, { constraint }).status, path).toBe(400);
    expect(s.apiFetch('POST', `${P}/commits`, { changes: [{ operation: 'create', element: { '@type': 'PartUsage', attrs: { note: constraint } } }] }).status).toBe(400);
    expect(() => evaluateQuery(buildSampleModel(), { constraint } as never)).toThrow(/nested too deep/);
  });

  it('is answered where it is nested as deep as a query may be', () => {
    const s = server();
    const total = (n: number) => (s.apiFetch('POST', '/queries', { constraint: deep(n) }).body as { total: number }).total;
    expect(total(100)).toBe(total(0));
    expect(total(100)).toBeGreaterThan(0);
  });
});
