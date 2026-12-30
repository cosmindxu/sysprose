/** What states a value and what is a thing, told by what it is of and never by the word before its name. */
import { expect, it } from 'vitest';
import { effectiveQualifiedName } from '@semantics/inheritance';
import { statesValue } from '@semantics/states-value';
import { loadModelText } from '@text/load';

it('a value is told by what it is of, whatever word it is written with', async () => {
  const { model } = await loadModelText(
    `package P {
      private import ScalarValues::*;
      attribute def Mass; enum def Color { red; blue; }
      part def C { attribute y : Real default = 1.0; attribute m : Mass; attribute c : Color; }
      part c0 : C { :>> y = 2.0; ref z : Real; :>> c = Color::red; }
      part def F { part one : C; ref two : C; ref three = one; }
      part f : F { :>> one; ref part :>> two = c0; }
      k : Real = 5.0; five = 5.0; same = k; other = c0; ring = ring;
      attribute w = 3.0; part p; action a { in x : Real; in t : C; }
    }`,
    { fileName: 'P.sysml' },
  );
  const said = (path: string): boolean => {
    const at = model!.all().find((e) => effectiveQualifiedName(model!, e.id) === `P::${path}`)!;
    expect(at, path).toBeDefined();
    return statesValue(model!, at);
  };
  const values = ['C::y', 'C::m', 'C::c', 'c0::y', 'c0::z', 'c0::c', 'k', 'five', 'same', 'w', 'a::x'];
  const things = ['c0', 'F::one', 'F::two', 'F::three', 'f::one', 'f::two', 'other', 'ring', 'p', 'a::t', 'a'];
  expect(Object.fromEntries([...values, ...things].map((n) => [n, said(n)]))).toEqual(Object.fromEntries([...values.map((n) => [n, true]), ...things.map((n) => [n, false])]));
});
