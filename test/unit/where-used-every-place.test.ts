/**
 * Where an element is used is every place that bears its name: what a rename writes anew, no more and no less.
 *
 * The texts of `every-place.ts` bear each name once, so the right answer is known without the code: each statement with the word in
 * it, but for the one that declares it. A statement is found by its place in the text. The texts are asked as they stand and as they
 * are saved, for of a typing or a connection the model keeps what it joins, and its path is the one it is saved by.
 */
import { describe, expect, it } from 'vitest';
import { whereUsed } from '../../src/api/analytics';
import { isRelationship, type ElementRecord } from '../../src/core/index';
import { parseModel } from '../../src/text';
import { serializeUserModelSignals } from '../../src/text/health';
import { EVERY_PLACE } from '../support/every-place';

/** `then fork split1;` joins what stands before it, and `split1` it declares: a use of both that says neither. */
const JOINED_UNSAID = ['two', 'split1', 'meet1', 'pick1'];

const isNamed = (e: ElementRecord): boolean => !isRelationship(e.eClass) && e.attrs.implicit !== true && e.attrs.isLibrary !== true;
const namesOf = (e: ElementRecord): string[] => [e.declaredName, e.declaredShortName].filter((n): n is string => !!n);

/** What is wrong with the answers for the names of `text`. */
function wrongIn(text: string): string[] {
  const { model, ranges } = parseModel(text);
  const all = model!.all();
  const span = new Map(all.flatMap((e) => {
    const r = ranges.get(e.id);
    if (r === undefined) return [];
    const [from, to] = [r.start.offset, r.end.offset];
    // The range of `action a send new S() to b;` ends at the name of the action, that of a loop before its `until`.
    const isCut = !isRelationship(e.eClass) && !/[;}]\s*$/.test(text.slice(from, to));
    return [[e.id, { from, to: to + (isCut ? text.slice(to).search(/[;{]/) : (/^\s*until[^;]*;/.exec(text.slice(to))?.[0].length ?? 0)) }] as const];
  }));
  /** The statement `e` is, or stands in. */
  const statement = (e: ElementRecord): string => {
    let at: ElementRecord | undefined = e;
    while (at !== undefined && !span.has(at.id)) at = at.ownerId === null ? undefined : model!.get(at.ownerId);
    return at === undefined ? '' : `${span.get(at.id)!.from}: ${text.slice(span.get(at.id)!.from, span.get(at.id)!.to).replace(/\s+/g, ' ').slice(0, 90)}`;
  };
  const length = (e: ElementRecord): number => span.get(e.id)!.to - span.get(e.id)!.from;
  /** The innermost element whose statement has the place `offset` of the text. */
  const at = (offset: number): ElementRecord => all.filter((e) => span.has(e.id) && span.get(e.id)!.from <= offset && span.get(e.id)!.to > offset).sort((a, b) => length(a) - length(b))[0]!;
  const wrong: string[] = [];
  for (const word of new Set(all.filter(isNamed).flatMap(namesOf))) {
    // `perform a;` and what declares `a` both bear the name: one of them is the declaration.
    const results = all.filter((e) => isNamed(e) && namesOf(e).includes(word)).map((e) => {
      const own = statement(e);
      const isOwn = (r: ElementRecord): boolean => statement(r) === own || (isRelationship(r.eClass) && r.ownerId === e.id && span.has(r.id) && span.get(r.id)!.from >= span.get(e.id)!.from && span.get(r.id)!.to <= span.get(e.id)!.to);
      const said = new Set(namesOf(e).flatMap((n) => [...text.matchAll(new RegExp(`\\b${n}\\b`, 'g'))]).map((m) => at(m.index)).filter((h) => !isOwn(h)).map(statement));
      const holders = whereUsed(model!, e.id).references.map((r) => model!.get(r.relationshipId)!).filter((h) => !isOwn(h));
      const used = new Set(holders.map(statement));
      const says = (s: string): boolean => namesOf(e).some((n) => new RegExp(`\\b${n}\\b`).test(text.slice(Number.parseInt(s)).split(/[;{]/)[0]!));
      return [...[...said].filter((s) => !used.has(s)).map((s) => `${word} is not found in ${s}`), ...[...used].filter((s) => !said.has(s) && !says(s) && !JOINED_UNSAID.includes(word)).map((s) => `${word} is no name in ${s}`)];
    });
    if (!results.some((r) => r.length === 0)) wrong.push(...results.sort((a, b) => a.length - b.length)[0]!);
  }
  return wrong;
}

describe.each(Object.entries(EVERY_PLACE))('in the text of %s', (_, text) => {
  it('each statement with the name in it is a use, and no other is', () => {
    // A path is saved from the package of the file on, where the text may begin nearer.
    const root = /^package (\w+)/.exec(text)![1]!;
    expect(wrongIn(text).filter((w) => !w.startsWith(`${root} is no name`))).toEqual([]);
  });
  it('and so in the text it is saved as', () => {
    expect(wrongIn(serializeUserModelSignals(parseModel(text).model!).text)).toEqual([]);
  });
});
