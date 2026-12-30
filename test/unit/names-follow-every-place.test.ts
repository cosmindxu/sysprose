/**
 * Every place a name stands in follows a rename, and a deletion or a move says which names mean nothing after it.
 *
 * The texts of `every-place.ts` bear each name once, so what is right is known without the code: after a rename the saved text is
 * the text with the word replaced. The lists of places and of what is no place are held against the serializer, so an attribute
 * or a relationship that is new cannot be left out unseen.
 */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isRelationship, RELATIONSHIP_KINDS, type ElementRecord, type Model } from '../../src/core/index';
import { parseModel } from '../../src/text';
import { HOLDS_NAMES, NOT_NAMES } from '../../src/text/follow-names';
import { serializeUserModelSignals } from '../../src/text/health';
import { EVERY_PLACE } from '../support/every-place';

vi.mock('../../src/library/full-library', () => ({ loadFullStandardLibrary: () => {}, preloadFullLibrary: async () => {} }));
vi.mock('../../src/library/standard-library', () => ({ loadCuratedLibrary: () => {} }));
import { useAppStore } from '../../src/ui/store';

const st = () => useAppStore.getState();
const load = (text: string): void => useAppStore.setState({ model: parseModel(text).model!, undoStack: [], redoStack: [], diagnostics: [], drive: { ...st().drive, notice: null } });
const written = (model: Model): string => serializeUserModelSignals(model).text;
const notice = (): string => st().drive.notice?.message ?? '';
const bears = (e: ElementRecord, name: string): boolean => !isRelationship(e.eClass) && e.attrs.implicit !== true && (e.declaredName === name || e.declaredShortName === name);
const namesOf = (text: string): string[] => [...new Set(parseModel(text).model!.all().filter((e) => !isRelationship(e.eClass) && e.attrs.implicit !== true).flatMap((e) => [e.declaredName, e.declaredShortName]).filter((n): n is string => !!n))];
beforeEach(() => load('package P { }'));

describe.each(Object.entries(EVERY_PLACE))('in the text of %s', (_, text) => {
  it('a rename is written wherever the name stands', () => {
    const wrong: string[] = [];
    for (const name of namesOf(text)) {
      const right = written(parseModel(text.replace(new RegExp(`\\b${name}\\b`, 'g'), `${name}Z`)).model!);
      // `perform a;` and what declares `a` both bear the name: one of them is the declaration.
      const results = parseModel(text).model!.all().filter((e) => bears(e, name)).map((_e, i) => {
        load(text);
        const at = st().model.all().filter((e) => bears(e, name))[i]!;
        st().updateElement(at.id, at.declaredName === name ? { declaredName: `${name}Z` } : { declaredShortName: `${name}Z` });
        return notice() === '' ? written(st().model) : notice();
      });
      if (!results.includes(right)) wrong.push(`${name}: ${results[0]}`);
    }
    expect(wrong).toEqual([]);
  });
  it('a deletion says which names mean nothing now', () => {
    const wrong: string[] = [];
    for (const name of namesOf(text)) {
      load(text);
      const at = st().model.all().filter((e) => bears(e, name));
      if (at.length !== 1) continue;
      st().deleteElement(at[0]!.id);
      const left = written(st().model).split('\n').filter((l) => new RegExp(`\\b${name}\\b`).test(l) && !l.trimStart().startsWith('//'));
      if (left.length > 0 && !notice().includes(name)) wrong.push(`${name}: ${left[0]!.trim()} [${notice()}]`);
    }
    expect(wrong).toEqual([]);
  });
  it('a move is followed, or it is said which names mean nothing now', () => {
    const wrong: string[] = [];
    const place = `${text}\npackage Attic { }`;
    const says = (t: string): string[] => parseModel(t).diagnostics.map((d) => d.message);
    const before = new Set(says(place));
    for (const name of namesOf(text)) {
      load(place);
      const at = st().model.all().filter((e) => bears(e, name));
      if (at.length !== 1 || at[0]!.ownerId === null) continue;
      st().reparent(at[0]!.id, st().model.resolveQualifiedName('Attic')!.id);
      const now = says(written(st().model)).filter((m) => !before.has(m) && /Unresolved/.test(m));
      if (now.length > 0 && notice() === '') wrong.push(`${name}: ${now[0]}`);
    }
    expect(wrong).toEqual([]);
  });
});

/** The attributes the serializer writes a text from: `el.attrs.x`, `attrs['x']`, `attrStr(el, 'x')`. */
const writtenFrom = (): string[] => {
  const source = readFileSync('src/text/serializer.ts', 'utf-8');
  return [...new Set([...source.matchAll(/attrs\??\.([A-Za-z]\w*)|attrs\[(?:[^\]]*\? )?'(\w+)'(?: : '(\w+)')?\]|attrStr\(\w+, '(\w+)'\)/g)].flatMap((m) => m.slice(1).filter((x) => x !== undefined)))].sort();
};
/** Relationships the text has no statement for: what holds a member, a value or a result, and what the notation writes another way. */
const NO_STATEMENT = ['OwningMembership', 'FeatureMembership', 'VariantMembership', 'Specialization', 'Conjugation', 'Connector', 'SuccessionFlow', 'TransitionFeature', 'Expose', 'FeatureValue', 'ResultExpressionMembership'];
/** Read from older saved models; the text gives none. */
const NOT_FROM_TEXT = ['from', 'to', 'targetSpelled'];

describe('no place is left out', () => {
  const every = Object.values(EVERY_PLACE).flatMap((text) => parseModel(text).model!.all());
  it('each attribute the text is written from is known to hold names, or to hold none', () => {
    expect(writtenFrom().filter((a) => !(a in HOLDS_NAMES) && !NOT_NAMES.has(a))).toEqual([]);
    expect(Object.keys(HOLDS_NAMES).filter((a) => NOT_NAMES.has(a))).toEqual([]);
  });
  it('so is each text the reading of the examples leaves in an attribute', () => {
    const held = new Set(every.flatMap((e) => Object.entries(e.attrs).filter(([, v]) => typeof v === 'string' || (Array.isArray(v) && v.some((x) => typeof x === 'string'))).map(([k]) => k)));
    expect([...held].filter((a) => !(a in HOLDS_NAMES) && !NOT_NAMES.has(a))).toEqual([]);
    expect(Object.keys(HOLDS_NAMES).filter((a) => !held.has(a) && !NOT_FROM_TEXT.includes(a))).toEqual([]);
  });
  it('each kind of relationship with a statement of its own is in one of the texts', () => {
    const kinds = new Set(every.map((e) => e.eClass));
    expect(RELATIONSHIP_KINDS.filter((k) => !kinds.has(k) && !NO_STATEMENT.includes(k))).toEqual([]);
    expect(NO_STATEMENT.filter((k) => kinds.has(k))).toEqual([]);
  });
});
