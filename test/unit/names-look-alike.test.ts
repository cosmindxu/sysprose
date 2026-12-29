/** `name-looks-alike`, and `constraint-value-not-read`: what a text says to an eye and not to the tool (review of 2026-12-28). */
import { describe, expect, it } from 'vitest';
import { parseModel } from '@text/index';
import { validate } from '@validation/index';

const found = (text: string, rule = 'name-looks-alike') => {
  const read = parseModel(text);
  expect(read.diagnostics.filter((d) => d.severity === 'error'), text).toEqual([]);
  return validate(read.model).filter((d) => d.ruleId === rule);
};
const messages = (text: string, rule?: string) => found(text, rule).map((d) => d.message);

describe('names that can be taken for others', () => {
  it('a character that turns the text round, or shows nothing, is named by its code and not written into the message', () => {
    for (const c of ['\u202e', '\u2066', '\u200b', '\u200f', '\ufeff', '\u00ad']) {
      const said = messages(`package P { part def 'Pu${c}mp'; }`);
      const code = `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
      expect(said, code).toHaveLength(1);
      expect(said[0]).toContain(`"Pu<${code}>mp"`);
      expect(said[0]).not.toContain(c);
    }
  });

  it('a word of Latin letters with one of another script that has the shape of a Latin one', () => {
    const [said, ...more] = messages("package P { part def 'Pum\u0440'; }");
    expect(more).toEqual([]);
    expect(said).toContain('U+0440 looks like p');
    expect(messages("package P { part <'\u0410B1'> x; }"), 'a short name too').toHaveLength(1);
  });

  it('two names that look the same and are two', () => {
    const said = messages("package P { part def 'CAP'; part def '\u0421\u0410\u0420'; }");
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('look the same and are two names');
    expect(messages("package P { part def 'caf\u00e9'; part def 'cafe\u0301'; }"), 'one letter written in two ways').toHaveLength(1);
  });

  it('leaves alone names of one script, the Greek of formulas, and joiners where a script writes them', () => {
    expect(
      messages(`package P {
        part def '\u041d\u0430\u0441\u043e\u0441'; part def '\u0391\u03bd\u03c4\u03bb\u03af\u03b1'; part def '\u6cf5'; part def 'Pump'; part def 'Pompe \u00e0 chaleur';
        attribute '\u0394t'; attribute '\u03bcF'; attribute '\u03a9'; attribute '\u03c1'; attribute p; attribute '\u03bd'; attribute v; attribute '\u03c1_air'; attribute p_air;
        attribute 'm\u00b2'; attribute m2; attribute '\u03b7max'; attribute l1; attribute I1; attribute O; attribute '0';
        part def '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645'; part def '\u{1f468}\u200d\u{1f680}';
        part def Pump2 :> Pump; part a : Pump; part b : Pump2 { part a : Pump; }
      }`),
    ).toEqual([]);
  });
});

describe('a constraint whose condition is written as its value', () => {
  const RULE = 'constraint-value-not-read';
  it('is said to be read by no check, and one with a body is not', () => {
    const said = messages('package P { part p { attribute m = 5.0; constraint c = m < 4.0; constraint d { m < 9.0 } } }', RULE);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('`{ m < 4.0 }`');
    expect(messages('package P { requirement r { attribute m = 5.0; require constraint c = m < 4.0; } }', RULE)).toHaveLength(1);
    expect(messages('package P { constraint def K { in x = 1.0; x < 2.0 } part p { attribute m = 5.0; constraint d : K { in x = m; } } }', RULE)).toEqual([]);
  });
});
