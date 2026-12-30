/**
 * A feature that an equation and a binding give two values has none, and neither has one that a further binding joins to it: `bind w = e.q;`
 * with 300 for e.q beside `7.0 == w`, and `bind x = w;`. Nothing of the model says which of the two x is.
 */
import { describe, expect, it } from 'vitest';
import { ModelApi } from '../../src/api/sdk';
import { verifyModel } from '../../src/api/verification';
import { propagateValues } from '../../src/semantics/connectors';
import { loadModelText } from '../../src/text/load';

const TYPES = {
  'e.q without a value in its type': 'part def E { attribute q : Real; }',
  'e.q with a default in its type': 'part def E { attribute q : Real default = 1.0; }',
  'e.q with a default further up': 'part def E0 { attribute q : Real default = 1.0; } part def E :> E0;',
};
const GIVEN = { 'by its path': 'part e : E; attribute :>> e.q = 300.0;', 'in the part': 'part e : E { attribute :>> q = 300.0; }' };

async function said(type: string, body: string, of = 'part h'): Promise<{ definite: string[]; table: string[] }> {
  const { model } = await loadModelText(`package P { private import ScalarValues::*; ${type} ${of} { ${body} constraint c7 { x == 7 } constraint c300 { x == 300 } attribute p : Real = x; constraint p7 { p == 7 } } ${of === 'part h' ? '' : 'part h : H;'} }`, { fileName: 'm.sysml' });
  const name = (id: string): string => model!.qualifiedName(id);
  const definite: string[] = [];
  for (const c of new ModelApi(model!).checkConstraints()) if (/::[cp]\d+$/.test(name(c.id))) for (const r of [c, ...(c.instances ?? [])]) if (r.result !== 'unknown') definite.push(`check ${name(c.id)} ${r.result}`);
  for (const engine of ['smt', 'literal'] as const) for (const r of (await verifyModel(model!, { engine })).results) if (/::[cp]\d+/.test(r.clause.qualifiedName) && r.claim !== 'inconclusive') definite.push(`${engine} ${r.clause.qualifiedName} ${r.claim}`);
  return { definite, table: [...propagateValues(model!)].filter(([id]) => /::[wxp]$/.test(name(id))).map(([id, v]) => `${name(id)} ${String(v)}`) };
}

describe('a feature joined to one that has two values', () => {
  const nothing = { definite: [], table: [] };
  for (const [what, type] of Object.entries(TYPES)) for (const [how, given] of Object.entries(GIVEN)) {
    it(`${what}, given ${how}`, async () => {
      const lines = ['attribute w : Real; attribute x : Real;', given, 'bind w = e.q; bind x = w;', 'assert constraint { 7.0 == w }'];
      expect(await said(type, lines.join(' '))).toEqual(nothing);
      expect(await said(type, [...lines].reverse().join(' '))).toEqual(nothing);
      expect(await said(type, lines.join(' '), 'part def H')).toEqual(nothing);
    }, 60_000);
  }
  it('has the one value where the two are the same', async () => {
    const r = await said(TYPES['e.q without a value in its type'], 'attribute w : Real; attribute x : Real; part e : E { attribute :>> q = 7.0; } bind w = e.q; bind x = w; assert constraint { 7.0 == w }');
    expect(r.definite.filter((x) => x.startsWith('check'))).toEqual(['check P::h::c7 satisfied', 'check P::h::c300 violated', 'check P::h::p7 satisfied']);
  }, 60_000);
});
