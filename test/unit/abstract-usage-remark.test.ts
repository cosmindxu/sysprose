import { expect, it } from 'vitest';
import { loadModelText } from '@text/load';

const said = async (body: string): Promise<string[]> => {
  const l = await loadModelText(`package P { private import ScalarValues::*;\n${body}\n}`, { fileName: 'm.sysml' });
  return l.report.diagnostics.filter((d) => d.code === 'validation/modifier-not-read' && /special may replace/.test(d.message)).map((d) => d.message);
};
const A = 'abstract part def A { attribute m : Real default = 1.0; attribute k : Real = 2.0; attribute unread : Real default = 1.0; constraint c { m <= k } } part def B :> A { attribute :>> m = 5.0; }';

it('says that a usage of an abstract definition is judged at a default a special may replace', async () => {
  const [one, ...more] = await said(`${A} part a : A;`);
  expect(more).toEqual([]);
  expect(one).toMatch(/P::A is written `abstract`.*P::a.*`m` at the default/);
  expect(one).not.toMatch(/unread|`k`/);
});

it.each(['part b : B;', 'part a : A { attribute :>> m = 1.5; }', 'abstract part a : A;'])('says nothing of %s', async (usage) => {
  expect(await said(`${A} ${usage}`)).toEqual([]);
});
