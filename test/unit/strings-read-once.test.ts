/** One value of a string for every reader: a literal is equal to itself, whatever escapes it is written with. */
import { describe, expect, it } from 'vitest';
import { ModelApi } from '../../src/api/sdk';
import { escaped, stringValue, unescaped } from '../../src/core/strings';
import { fmiVariablesOf, fmiModelDescription } from '../../src/interop/fmi/model-description';
import { parseModelDescription } from '../../src/interop/fmi/import';
import { runActionFlow, runStateMachine } from '../../src/semantics/execute';
import { parseModel } from '../../src/text';
import { serializeUserModelSignals } from '../../src/text/health';

const model = (text: string) => parseModel(text).model!;
const id = (m: ReturnType<typeof model>, path: string): string => m.resolveQualifiedName(path)!.id;
const results = (text: string): Record<string, string> => {
  const m = model(text);
  return Object.fromEntries(new ModelApi(m).checkConstraints().map((c) => [m.require(c.id).declaredName, c.result]));
};

/** What is written between the quotes, and another string that reads alike where an escape is dropped or kept. */
const WRITTEN: [string, string][] = [['C:\\\\tmp', 'C:tmp'], ['a\\"b', 'ab'], ['a\\nb', 'anb'], ['a\\tb', 'atb'], ["it\\'s", 'its'], ['see [3]', 'see']];

describe.each(WRITTEN)('the string "%s"', (s, other) => {
  it('is equal to itself, said directly, inherited, by a path, by another feature', () => {
    const T = `package P { part def D { attribute v = "${s}"; attribute u; assert constraint own { v == "${s}" } assert constraint unlike { v != "${s}" } }
      part p : D; part def H :> D { attribute w = v; assert constraint heir { w == "${s}" } } part h : H; attribute z = p.v;
      assert constraint path { p.v == "${s}" } assert constraint turned { "${s}" == p.v } assert constraint through { z == "${s}" } assert constraint other { p.v == "${other}" } }`;
    const got = results(T);
    for (const name of ['own', 'heir', 'path', 'turned', 'through']) expect([name, got[name]]).toEqual([name, 'satisfied']);
    for (const name of ['unlike', 'other']) expect([name, got[name]]).toEqual([name, 'violated']);
  });
  it('is saved as it is written, and exported as what it says', () => {
    const m = model(`package P { part def D { attribute v : String = "${s}"; } }`);
    expect(serializeUserModelSignals(m).text).toContain(`"${s}"`);
    expect(fmiVariablesOf(m, id(m, 'P::D')).map((v) => v.start)).toEqual([unescaped(s)]);
    expect(parseModelDescription(fmiModelDescription(m, id(m, 'P::D')).xml).variables.map((v) => v.start)).toEqual([unescaped(s)]);
  });
  it('decides a guard of an action and of a state', () => {
    const m = model(`package P { action def A { attribute v = "${s}"; action a1; action a2; action a3; first start then a1; first a1 if v == "${s}" then a2; first a1 if v == "${other}" then a3; } }`);
    const names = JSON.stringify(runActionFlow(m, id(m, 'P::A')));
    expect(names).toContain('a2');
    expect(names).not.toContain('"a3"');
    const n = model(`package P { state def S { attribute v = "${s}"; entry; then i; state i; state yes; state no; transition first i if v == "${other}" then no; transition first i if v == "${s}" then yes; } }`);
    expect(runStateMachine(n, id(n, 'P::S'), []).visited.map((v) => n.require(v).declaredName)).toEqual(['i', 'yes']);
  });
});

describe('the text of a string', () => {
  it('is one literal or none', () => {
    expect(stringValue('"a" + "b"')).toBeUndefined();
    expect(stringValue('a')).toBeUndefined();
    expect(stringValue(' "" ')).toBe('');
  });
  it('comes back from what is written for it', () => {
    for (const s of ['a\nb', 'a\\nb', '\t"\'', '\\', '']) for (const q of ['"', "'"] as const) expect(unescaped(escaped(s, q))).toBe(s);
    expect(unescaped(JSON.stringify('\u0001x"\\').slice(1, -1))).toBe('\u0001x"\\');
  });
  it('is read in a name in quotes the same way, and saved so', () => {
    const T = "package P { attribute 'a\\nb' = 1; attribute 'anb' = 2; attribute 'it\\'s' = 3; assert constraint c { 'a\\nb' == 1 and 'anb' == 2 } }";
    const m = model(T);
    expect(m.all().flatMap((e) => e.declaredName ?? [])).toEqual(['P', 'a\nb', 'anb', "it's", 'c']);
    const saved = serializeUserModelSignals(m).text;
    expect(saved).toContain("attribute 'a\\nb' = 1;");
    expect(results(saved)).toEqual({ c: 'satisfied' });
  });
});
