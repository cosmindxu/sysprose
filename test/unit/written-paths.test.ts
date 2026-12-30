/**
 * A statement that names something by a path (`assign s.level := 9.0;`) is saved with the path it is written with: `.` goes on in
 * a feature, `::` in what holds the name. The segments are pieces of the statement's own words, of each other, and quoted.
 */
import { describe, expect, it } from 'vitest';
import { parseModel } from '../../src/text';
import { serializeUserModelSignals } from '../../src/text/health';

const STATEMENTS: Readonly<Record<string, readonly [before: string, after: string, around: string]>> = {
  assign: ['assign ', ' := 9.0;', 'action'],
  send: ['send ', ';', 'action'],
  'send to': ['send ', ' to b;', 'action'],
  'then send': ['then send ', ';', 'action'],
  terminate: ['terminate ', ';', 'action'],
  perform: ['perform ', ';', 'part'],
  'perform with a body': ['perform ', ' { in q = 1.0; }', 'part'],
  exhibit: ['exhibit ', ';', 'part'],
  include: ['include ', ';', 'use case'],
  assert: ['assert ', ';', 'part'],
  'assert not': ['assert not ', ';', 'part'],
  require: ['require ', ';', 'requirement'],
  assume: ['assume ', ';', 'requirement'],
  frame: ['frame ', ';', 'requirement'],
  'verify in an objective': ['verify ', ';', 'objective'],
  'do in a state': ['do ', ';', 'state'],
  'entry in a state': ['entry ', ';', 'state'],
  variant: ['variant ', ';', 'variation part'],
};
const RESERVED = /^(?:as|at|do|if|in|to|by|or|and|not|end|for|use|var|all|new|out|ref|def|end|rep|via|xor|let|hastype|istype)$/;
/** Pieces of a word that can be names. */
const pieces = (word: string): string[] => [1, 2, 3, 4].flatMap((n) => [0, 1, 2, 3].map((i) => word.slice(i, i + n))).filter((x, i, all) => x !== '' && x !== word && !RESERVED.test(x) && all.indexOf(x) === i);
const inside = (around: string, statement: string): string =>
  around === 'objective' ? `package P { verification v { objective { ${statement} } } }` : `package P { ${around} z { ${statement} } }`;
/** The text of a model without what stands between its words: comments, breaks, indents; `frame ::> a.b;` is another way to write `frame a.b;`. */
const bare = (text: string): string => text.replace(/\/\*[^]*?\*\//g, ' ').replace(/::>/g, ' ').replace(/\s+/g, ' ').replace(/ ?(\.|::) ?/g, '$1').trim();

describe.each(Object.entries(STATEMENTS))('%s', (_, [before, after, around]) => {
  const words = before.trim().split(' ').flatMap(pieces);
  const paths = [
    ...words.flatMap((w) => [`${w}.level`, `${w}::level`, `level.${w}`, `${w}.${w}`]),
    'level.l', 'level.eve', 'l.level', 'level::vel.e', 'le.level::l', 'a.b.a', 'a::b.a', 'a.b::a',
    `'${before.trim()} x'.x`, `'a.b'.b`, `'a.b'::b`, `'a::b'.a`, `x.'x.y'`, `'it\\'s'.s`, `s . /* s.t :: */ t`, `s :: /* . */ t`,
  ];
  it('is saved with its path as it is written', () => {
    const wrong: string[] = [];
    for (const path of paths) {
      const statement = before + path + after;
      const read = parseModel(inside(around, statement));
      if (read.diagnostics.some((d) => d.code?.startsWith('parse/'))) wrong.push(`not read: ${statement}`);
      const saved = bare(serializeUserModelSignals(read.model!).text);
      if (!saved.includes(bare(statement).replace(/;$/, ''))) wrong.push(`${statement} → ${saved}`);
    }
    expect(wrong).toEqual([]);
  });
});
