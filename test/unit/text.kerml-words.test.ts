/** A KerML word or `initial` at the start of a statement: a name where the text says so, a refusal or a control node otherwise. */
import { describe, it, expect } from 'vitest';
import { checkText } from '@text/check';
import { parseModel } from '@text/index';
import { serializeModel } from '@text/serializer';

const WORDS = ['type', 'classifier', 'class', 'datatype', 'struct', 'association', 'behavior', 'interaction', 'function', 'predicate', 'metaclass', 'feature', 'step', 'expr', 'bool', 'inv', 'connector', 'multiplicity', 'namespace'];
const codes = async (body: string) =>
  (await checkText(`package P { part def T; part a; part b; ${body} }`, { library: 'none' })).diagnostics.map((d) => d.code);
const own = (body: string) => parseModel(`package P { ${body} }`).model.all().filter((e) => e.eClass !== 'Package');

describe('a KerML word that starts a declaration with no name', () => {
  it.each(WORDS)('%s is refused once', async (w) => {
    for (const form of [`${w};`, `${w} { }`, `${w} { part x; }`, `${w} : T { part x; }`, `${w} :> a;`, `${w} from a to b;`, `abstract ${w} { }`, `in ${w} { part x; }`]) {
      expect(await codes(form), form).toEqual(['mapper/unsupported-keyword']);
    }
  });

  it.each(WORDS)('%s is a name where a type, a value, `ref` or an enumeration says so', async (w) => {
    for (const form of [`${w} : T;`, `${w} = 1;`, `in ref ${w} : T;`, `in ${w} : T;`, `ref ${w} { }`, `enum def L { ${w}; }`]) {
      expect(await codes(form), form).toEqual([]);
      expect(own(form).some((e) => e.declaredName === w), form).toBe(true);
    }
  });
});

describe('`initial`', () => {
  it.each(['part def M', 'action def M', 'state def M', 'package M'])('stands alone as the control node in `%s`', (owner) => {
    expect(own(`${owner} { initial; }`).map((e) => e.eClass)).toContain('InitialNode');
  });

  it.each([
    ['attribute initial;', 'AttributeUsage', "attribute 'initial';"],
    ['action initial;', 'ActionUsage', "action 'initial';"],
    ['ref initial;', 'ReferenceUsage', "ref 'initial';"],
    ['initial = 1;', 'ReferenceUsage', "'initial' = 1;"],
    ['enum def L { initial; }', 'EnumerationUsage', "'initial';"],
    ['enum def L { initial = 1; }', 'EnumerationUsage', "'initial' = 1;"],
  ])('`%s` declares one element of that name', (text, eClass, written) => {
    const { model } = parseModel(`package P { ${text} }`);
    const made = model.all().filter((e) => e.eClass !== 'Package' && e.eClass !== 'EnumerationDefinition');
    expect(made.map((e) => [e.eClass, e.declaredName])).toEqual([[eClass, 'initial']]);
    expect(serializeModel(model)).toContain(written);
  });
});

it('`done;` is a control node and `start;` a name, as before', () => {
  expect(own('done;').map((e) => e.eClass)).toEqual(['DoneNode']);
  expect(own('start;').map((e) => [e.eClass, e.declaredName])).toEqual([['ReferenceUsage', 'start']]);
});
