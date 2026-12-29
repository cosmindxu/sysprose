/**
 * A word that is a keyword here and a name in the standard: SysML v2 8.2.2.1.2 does not reserve it, so its author is told how to write it.
 */
import { describe, expect, it } from 'vitest';
import { parseModel } from '../../src/text';
import { serializeUserModelSignals } from '../../src/text/health';
import { keywordsAsNames } from '../../src/text/langium/keyword-names';

const WORDS =
  'assoc bool chains class composite conjugates const datatype derive differences disjoint expr featured initial intersects inv inverse namespace new portion readonly redefinition refine struct subclassifier subset subtype trace typed typing unions var'.split(' ');
const said = (text: string) => parseModel(text).diagnostics.filter((d) => d.code === 'mapper/keyword-as-name');

describe('a keyword in the place of a name', () => {
  it.each(WORDS)('`%s` is named, with the form that is read', (word) => {
    const declared = said(`package P { attribute ${word}; }`);
    if (word === 'initial') expect(parseModel(`package P { attribute ${word}; }`).diagnostics).toEqual([]);
    else expect(declared.map((d) => [d.line, d.column, d.found])).toEqual([[1, 23, word]]);
    if (word !== 'initial') expect(declared[0]!.message).toBe(`\`${word}\` is a keyword here, so it is not read as a name. In quotes it is one: \`'${word}'\`.`);
    const read = said(`package P {\n  part d { attribute '${word}' = 2.0; }\n  assert constraint { d.${word} > 1.0 }\n}`);
    expect(read.map((d) => [d.line, d.column, d.severity])).toEqual([[3, 25, 'error']]);
    const quoted = parseModel(`package P { part d { attribute '${word}' = 2.0; } assert constraint { d.'${word}' > 1.0 } }`);
    expect(quoted.diagnostics).toEqual([]);
    expect(serializeUserModelSignals(quoted.model).text).toContain(`d.'${word}' > 1.0`);
  });

  it('and none where it is one', () => {
    for (const text of [
      'class A; class B specializes A; assoc struct S { end feature a; } datatype D; struct;',
      'in bool redefines onOccurrence; composite feature f; var feature v; feature g chains a.b; feature inverse of h;',
      'part p = new Part(); metadata def <derive> DeriveMetadata; metadata def <refine> R; #refine dependency a to b; #trace x;',
      "refine a by b; trace a to b; feature x typed by T; disjoint a from b; '.class' :> b; // the class: class;\n /* d.class */ first initial; then a;",
      'feature u unions a, b; feature i intersects a, b; subset a subsets b; subtype A :> B; inv { x > 1 } inv i { true } expr e { 1 }',
    ])
      expect(keywordsAsNames(text), text).toEqual([]);
  });
});
