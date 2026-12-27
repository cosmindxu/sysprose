/** Sets of requirements asked of a special share one reading of the model, unless they read one subject at two types. */
import { expect, it } from 'vitest';
import { loadModelText } from '../../src/text/load';
import { readOf } from '../../src/semantics/path-values';

it('one reading for sets that share no subject, another for one that reads a subject at another type', async () => {
  const { model } = await loadModelText(`package P {
    part def V; part def W :> V; part def W2 :> V; part def A; part def B :> A;
    requirement rv { subject s : V; } requirement rw { subject s : W; } requirement ra { subject s : A; }
  }`);
  const m = model!;
  const id = (name: string): string => [...m.all()].find((e) => e.declaredName === name && e.attrs.isLibrary !== true)!.id;
  const set = (of: string, ...requirements: string[]): { of: string; requirements: string[] } => ({ of: id(of), requirements: requirements.map(id) });
  const [v, w, b, w2] = readOf(m, [set('V', 'rv'), set('W', 'rv', 'rw'), set('B', 'ra'), set('W2', 'rv')]);
  expect(v).toBe(m); // its own type: nothing to read otherwise
  expect(b).toBe(w);
  expect(w2).not.toBe(w);
  const typeOf = (of: typeof m, r: string): string | undefined => of.typesOf(of.children(id(r)).find((e) => e.attrs.requirementRole === 'subject')!.id)[0]?.declaredName;
  expect([w!, w2!].map((of) => [typeOf(of, 'rv'), typeOf(of, 'rw'), typeOf(of, 'ra')])).toEqual([['W', 'W', 'B'], ['W2', 'W', 'A']]);
});
