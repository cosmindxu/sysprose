/** What the service answers after a commit, and what it does not take. */
import { beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { OslcServer } from '@api/oslc';
import { SysmlApiServer } from '@api/rest';
import { type ElementRecord, Model } from '@core/index';
import { createServer } from '../../src/server/app';

const PROJECT = '/projects/project-default';
/** A library package with one type, and a user's package with a part. */
function start() {
  const model = new Model();
  const lib = model.create('LibraryPackage', { declaredName: 'Lib', attrs: { isLibrary: true } });
  const real = model.create('DataType', { declaredName: 'Real', ownerId: lib.id, attrs: { isLibrary: true } });
  const pkg = model.create('Package', { declaredName: 'P' });
  const part = model.create('PartUsage', { declaredName: 'salt and pepper', ownerId: pkg.id });
  const srv = new SysmlApiServer(model);
  const commit = (...changes: object[]) => srv.apiFetch('POST', `${PROJECT}/commits`, { changes });
  return { model, srv, commit, real, pkg, part, oslc: new OslcServer(() => srv.headModel()) };
}
const create = (element: object) => ({ operation: 'create', element });
const errorOf = (r: { body: unknown }): string => String((r.body as { error?: string }).error);

describe('a commit', () => {
  it('neither deletes, changes nor fills the standard library, and makes nothing of what it stands beside', () => {
    const { srv, commit, real, pkg } = start();
    const good = create({ '@type': 'PartUsage', identifier: 'new', ownerId: pkg.id });
    for (const bad of [
      { operation: 'delete', identifier: real.id },
      { operation: 'update', identifier: real.id, element: { declaredName: 'x' } },
      create({ '@type': 'AttributeUsage', ownerId: real.id }),
    ]) {
      const r = commit(good, bad);
      expect(r.status).toBe(400);
      expect(errorOf(r)).toMatch(/Lib::Real belongs to the standard library/);
    }
    expect(srv.apiFetch('GET', '/elements/new').status).toBe(404);
    expect(srv.apiFetch('GET', `/elements/${real.id}`).status).toBe(200);
  });

  it('takes a typing by a type of the library, and a relationship written before its ends', () => {
    const { commit, pkg, real } = start();
    expect(commit(create({ '@type': 'FeatureTyping', ownerId: pkg.id, source: ['q'], target: [real.id] }), create({ '@type': 'PartUsage', identifier: 'q', ownerId: pkg.id })).status).toBe(201);
    // A client may bring a library of its own.
    expect(commit(create({ '@type': 'LibraryPackage', identifier: 'l2', attrs: { isLibrary: true } }), create({ '@type': 'DataType', ownerId: 'l2', attrs: { isLibrary: true } })).status).toBe(201);
  });

  it.each([
    ['a kind that is none', [create({ '@type': 'Banana' })], 400],
    ['an element of no kind', [create({ declaredName: 'x' })], 400],
    ['a relationship that leads nowhere', [create({ '@type': 'FeatureTyping', source: ['a'], target: ['b'] })], 400],
    ['a delete of what is not there', [{ operation: 'delete', identifier: 'nope' }], 404],
    ['an update of what is not there', [{ operation: 'update', identifier: 'nope', element: {} }], 404],
  ])('is refused for %s', (_, changes, status) => {
    const { srv, commit } = start();
    expect(commit(...changes).status).toBe(status);
    expect(srv.apiFetch('GET', `${PROJECT}/commits`).body).toHaveLength(1);
  });

  it('says that an update moves nothing and changes no kind, where it did neither without a word', () => {
    const { commit, part, pkg } = start();
    expect(errorOf(commit({ operation: 'update', identifier: part.id, element: { ownerId: null } }))).toMatch(/does not move/);
    expect(errorOf(commit({ operation: 'update', identifier: part.id, element: { '@type': 'PartDefinition' } }))).toMatch(/another kind/);
    expect(commit({ operation: 'update', identifier: part.id, element: { ownerId: pkg.id, '@type': 'PartUsage', declaredName: 'n' } }).status).toBe(201);
    // Deleted with its owner: the second delete of one commit has nothing left to do.
    expect(commit({ operation: 'delete', identifier: pkg.id }, { operation: 'delete', identifier: part.id }).status).toBe(201);
  });

  it('is followed by the older routes, by OSLC and by the elements of each project', () => {
    const { srv, commit, oslc, pkg, model } = start();
    expect(commit(create({ '@type': 'PartUsage', identifier: 'new', declaredName: 'new', ownerId: pkg.id })).status).toBe(201);
    expect(srv.apiFetch('GET', '/elements/new').status).toBe(200);
    expect((srv.apiFetch('POST', '/queries', { constraint: { property: 'name', operator: '=', value: 'new' } }).body as { total: number }).total).toBe(1);
    expect((srv.apiFetch('GET', '/analytics/metrics').body as { totalElements: number }).totalElements).toBe(3);
    expect((srv.apiFetch('GET', `${PROJECT}/elements`).body as { total: number }).total).toBe(model.size + 1);
    expect(oslc.oslcFetch('GET', '/oslc/elements/new').status).toBe(200);
    const other = srv.apiFetch('POST', '/projects', { name: 'two' }).body as { '@id': string };
    expect((srv.apiFetch('GET', `/projects/${other['@id']}/elements`).body as { total: number }).total).toBe(0);
  });
});

it('refuses a strategy of merging that is none, and a second tag of one name', () => {
  const { srv } = start();
  const branch = (srv.apiFetch('POST', `${PROJECT}/branches`, { name: 'b' }).body as { '@id': string })['@id'];
  const main = (srv.apiFetch('GET', `${PROJECT}/branches`).body as { '@id': string }[])[0]!['@id'];
  expect(srv.apiFetch('POST', `${PROJECT}/merge`, { source: branch, target: main, strategy: 'nonsense' }).status).toBe(400);
  const commit = (srv.apiFetch('GET', PROJECT).body as { defaultCommit: string }).defaultCommit;
  expect(srv.apiFetch('POST', `${PROJECT}/tags`, { name: 'v1', commit }).status).toBe(201);
  expect(srv.apiFetch('POST', `${PROJECT}/tags`, { name: 'v1', commit }).status).toBe(409);
});

describe('oslc.where', () => {
  let ask: (where: string) => { status: number; body: unknown };
  let part: ElementRecord;
  beforeAll(() => {
    const s = start();
    part = s.part;
    ask = (where) => s.oslc.oslcFetch('GET', `/oslc/query?oslc.where=${encodeURIComponent(where)}`);
  });
  const names = (r: { body: unknown }) => (r.body as Record<string, Record<string, string>[]>)['rdfs:member']!.map((m) => m['dcterms:title']);

  it('reads a kind and an element in every form the server writes them', () => {
    for (const kind of ['"PartUsage"', 'PartUsage', 'sysml:PartUsage', '<https://www.omg.org/spec/SysML/20250201/SysML#PartUsage>']) expect(names(ask(`rdf:type=${kind}`)), kind).toEqual(['salt and pepper']);
    for (const id of [`"${part.id}"`, `</oslc/elements/${part.id}>`]) expect(names(ask(`dcterms:identifier=${id}`)), id).toEqual(['salt and pepper']);
    expect(names(ask('dcterms:title="salt and pepper" and rdf:type=PartUsage'))).toEqual(['salt and pepper']);
  });

  it('leaves the library out, and says so', () => {
    const r = ask('');
    expect(names(r)).toEqual(['P', 'salt and pepper']);
    expect(r.body).toMatchObject({ 'oslc:totalCount': 2, 'dcterms:description': expect.stringMatching(/library/) });
  });

  it.each(['this is no clause', 'dcterms:title="P" and nonsense', 'dcterms:title="P" or rdf:type=Package', 'bogus=1', 'rdf:type=Banana', 'dcterms:title in ["P"]'])('is refused where it is not understood: %s', (where) => {
    expect(ask(where).status).toBe(400);
  });
});

it('answers 400 over HTTP, for a stored query too', async () => {
  const app = createServer({ seed: false });
  const server = await new Promise<Server>((done) => {
    const s = app.listen(0, '127.0.0.1', () => done(s));
  });
  try {
    const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const post = (path: string, body: unknown) => fetch(`${at}/api${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const query = { constraint: { property: 'name', operator: 'matches', value: '(?=a)' } };
    expect((await post('/queries', query)).status).toBe(400);
    const stored = (await (await post(`${PROJECT}/queries`, query)).json()) as { '@id': string };
    expect((await fetch(`${at}/api${PROJECT}/queries/${stored['@id']}/results`)).status).toBe(400);
    expect((await fetch(`${at}/oslc/query?oslc.where=no%20clause`)).status).toBe(400);
  } finally {
    await new Promise((done) => server.close(done));
  }
});
