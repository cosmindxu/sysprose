/** A clause built in the editor or by a program, beside the same one read from the text: the two are one constraint. */
import { describe, expect, it } from 'vitest';
import type { ElementId } from '../../src/core/index';
import { ModelApi } from '../../src/api/sdk';
import { obligationsReport } from '../../src/api/verification';
import { serializeElement } from '../../src/text/serializer';
import { validate } from '../../src/validation';
import { modelOf, named } from '../support/calc-calls';
import { LISTS } from '../support/forms';

const PLACES = {
  definition: (clause: string) => `part def V { attribute m : Real = 1500.0; attribute p : Real; part w : W; ${clause} }`,
  usage: (clause: string) => `part V { attribute m : Real = 1500.0; attribute p : Real; part w : W; ${clause} }`,
  package: (clause: string) => `package V { attribute m : Real = 1500.0; attribute p : Real; part w : W; ${clause} }`,
};
const DEFS = `${LISTS} part def W { attribute a : Real = 2.0; } constraint def Third { in x : Real; in y : Real; x == y / 3.0 }`;
const BODIES = ['p == m / 3.0', 'm <= 2000.0', 'm <= 1000.0', 'sum((m, w.a)) <= 1502.0', '(m, w.a)->forAll { in x : Real; x <= 1500.0 }'];
type Place = keyof typeof PLACES;

/** All that check, the worklist and the validation say, without the ids. */
async function said(api: ModelApi): Promise<unknown> {
  const { obligations } = await obligationsReport(api.model);
  return {
    check: api.checkConstraints().map((c) => [c.result, c.message]),
    rows: obligations.map((r) => [r.role, r.source, r.expression, r.encodable]),
    found: validate(api.model).map((d) => `${d.ruleId}: ${d.message}`).sort(),
  };
}
const saved = (api: ModelApi): string => serializeElement(api.model, named(api.model, 'P').id);
/** The model with `clause` in the text, and the one where `build` puts it in. */
async function both(place: Place, clause: string, build: (api: ModelApi, owner: ElementId) => void): Promise<[ModelApi, ModelApi]> {
  const load = async (c: string): Promise<ModelApi> => new ModelApi(await modelOf(`${DEFS} ${PLACES[place](c)}`));
  const built = await load('');
  build(built, named(built.model, 'V').id);
  return [await load(clause), built];
}

describe.each(Object.keys(PLACES) as Place[])('constraints built in a %s', (place) => {
  for (const role of ['assert', 'require', 'assume', undefined])
    for (const name of ['d', undefined]) {
      const head = (i: number): string => `${role ?? ''} constraint ${name === undefined ? '' : `${name}${i}`}`;
      const attrs: Record<string, string> = role === undefined ? {} : { requirementRole: role };
      it(`say what \`${head(0).trim()}\` of the text says`, async () => {
        const clauses = [...BODIES.map((body, i) => `${head(i)} { ${body} }`), `${head(BODIES.length)} : Third { in ref x = p; in ref y = m; }`];
        const [text, built] = await both(place, clauses.join(' '), (api, ownerId) => {
          const build = (i: number, more = {}): ElementId => api.create('ConstraintUsage', { ownerId, declaredName: name && `${name}${i}`, attrs: { ...attrs, ...more } }).id;
          for (const [i, expression] of BODIES.entries()) build(i, { expression });
          const typed = build(BODIES.length);
          api.create('FeatureTyping', { ownerId: typed, source: [typed], target: [named(api.model, 'Third').id] });
          for (const [declaredName, value] of [['x', 'p'], ['y', 'm']]) api.create('ReferenceUsage', { ownerId: typed, declaredName, attrs: { direction: 'in', value } });
        });
        expect(saved(built)).toBe(saved(text));
        expect(await said(built)).toEqual(await said(text));
        expect(built.checkConstraints().filter((c) => c.result === 'satisfied').length).toBeGreaterThan(0);
      }, 60_000);
    }
});

describe('a clause that says neither whether it declares its name nor whether it refers by it', () => {
  const clause = async (text: string, name: string): Promise<ModelApi> => {
    const api = new ModelApi(await modelOf(text));
    api.create('ConstraintUsage', { ownerId: named(api.model, 'V').id, declaredName: name, attrs: { requirementRole: 'assert', expression: 'm >= 1.0' } });
    return api;
  };
  it('names the constraint of that name where there is one', async () => {
    const api = await clause('part def V { attribute m : Real = 7.0; constraint lim { m <= 5.0 } }', 'lim');
    const text = new ModelApi(await modelOf('part def V { attribute m : Real = 7.0; constraint lim { m <= 5.0 } assert lim { m >= 1.0 } }'));
    expect(saved(api)).toMatch(/assert lim \{/);
    expect(await said(api)).toEqual(await said(text));
  });
  it('declares it beside another one that says neither, and the two names are found to be the same', async () => {
    const api = await clause('part def V { attribute m : Real = 7.0; }', 'd');
    api.create('ConstraintUsage', { ownerId: named(api.model, 'V').id, declaredName: 'd', attrs: { requirementRole: 'assert', expression: 'm <= 5.0' } });
    const text = new ModelApi(await modelOf('part def V { attribute m : Real = 7.0; assert constraint d { m >= 1.0 } assert constraint d { m <= 5.0 } }'));
    expect(validate(api.model).map((d) => d.ruleId)).toContain('duplicate-name');
    expect(await said(api)).toEqual(await said(text));
  });
  it('is no reading of a text that refers to nothing: that stays unread, also after a save', async () => {
    const model = await modelOf('part def V { attribute m : Real = 7.0; assert limm { m >= 1.0 } }');
    const api = new ModelApi(model);
    expect(saved(api)).toMatch(/assert limm \{/);
    expect(api.checkConstraints()).toEqual([expect.objectContaining({ result: 'unknown', message: expect.stringContaining('`limm` names nothing here') as string })]);
  });
});
