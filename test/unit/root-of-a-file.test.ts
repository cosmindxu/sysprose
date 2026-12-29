/**
 * What stands at the root of a file, in no package, is read like what is in one: a file is a namespace (SysML v2 §8.2.2.5.1).
 */
import { describe, expect, it } from 'vitest';
import { boundsReport } from '../../src/api/verification';
import { pathValuesNested } from '../../src/semantics/path-values';
import { namesBack } from '../../src/semantics/reading-names';
import { serializeUserModelSignals } from '../../src/text/health';
import { loadModelText } from '../../src/text/load';
import { validate } from '../../src/validation';

const load = async (text: string) => (await loadModelText(text, { fileName: 'm.sysml' })).model!;
const said = async (text: string): Promise<string[]> => validate(await load(text)).map((d) => `${d.severity} ${d.ruleId} ${d.message}`.replace(/Zz::/g, '')).sort();

const BODY = `private import ScalarValues::*;
  part def E { attribute x : Real = 3.0; attribute y : Real default = 1.0; }
  part p : E; attribute top : Real = 7.0; attribute low : Real = top - 6.0;
  part q : E { attribute z : Real = top; :>> y = low; }
  assert constraint { p.x <= top } assert constraint a { p.x > top } assert constraint b { low == 2.0 } assert constraint c { q.z == 8.0 } assert constraint d { q.y == 2.0 }
  package K { attribute k : Real = 2.0; attribute kk : Real = top; assert constraint e { top == 8.0 } assert constraint f { kk + k == 8.0 } }
  requirement def R { subject s : E; attribute max : Real; require constraint { s.x > max } }
  requirement r : R { :>> max = top; } satisfy r by p;`;

describe('a file with elements in no package', () => {
  it('gets the findings the same text in a package gets', async () => {
    const at = await said(BODY);
    expect(at).toEqual(await said(`package Zz { ${BODY} }`));
    for (const wrong of ['p.x > top', 'low == 2.0', 'q.z == 8.0', 'q.y == 2.0', 'top == 8.0', 'kk + k == 8.0']) expect(at.filter((x) => x.startsWith('warning') && x.includes(`violated: ${wrong}`)), wrong).toHaveLength(1);
    expect(at.some((x) => x.includes('violated: p.x <= top') || x.includes('could not be evaluated ("p.'))).toBe(false);
  });

  it('may have a relationship there', async () => {
    const at = await said('part def E { port o; port i; } part a : E; part b : E; connect a.o to b.i; flow a.o to b.i; allocate a to b; dependency from a to b; requirement r; satisfy r by a; first a then b; alias c for a;');
    expect(at.filter((x) => x.includes('orphan'))).toEqual([]);
  });

  it('is saved as it is, and its names are what they were', async () => {
    const model = await load(BODY);
    const before = model.all().length;
    const reading = pathValuesNested(model);
    for (const name of ['top', 'E::x', 'K::kk', 'R']) {
      const el = model.resolveQualifiedName(name)!;
      expect(namesBack(reading, reading.qualifiedName(el.id))).toBe(name);
      expect(reading.resolveQualifiedName(name)?.id).toBe(el.id);
    }
    expect(model.all().length).toBe(before);
    expect(serializeUserModelSignals(model).text).not.toContain('package P');
  });

  it('is bounded by a constraint at the root, and told by the names of the text', async () => {
    const text = (name: string): string => `part def E { attribute x : ScalarValues::Real; assert constraint { x >= 1.0 and x <= 10.0 } } part ${name} : E; assert constraint { ${name}.x <= 7.0 }`;
    // The second name has in it what the reading calls the file.
    for (const name of ['q', 'the_file_x']) {
      const report = await boundsReport(await load(text(name)), { measure: `${name}.x`, sense: 'max' });
      expect(report.bounds[0], name).toMatchObject({ outcome: 'optimum', value: 7 });
      expect(JSON.stringify(report).replaceAll('the_file_x', '')).not.toContain('the_file');
      expect(JSON.stringify(report)).not.toContain('the file_x');
    }
  });

  it('and one with packages only is read without a copy', async () => {
    const model = await load('package A { part x; } package B { part y; }');
    expect(pathValuesNested(model)).toBe(model);
  });
});
