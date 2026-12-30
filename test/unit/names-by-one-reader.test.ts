/**
 * Names written in ways that a rename once passed by: from the root (`$::lim`), in the end of a connection beside another
 * connection, and for a parameter of what a statement says by its name. What is right is worked out by hand; models by the
 * hundred are drawn in `names-through-edits.integration.test.ts`.
 */
import { describe, expect, it, vi } from 'vitest';
import { parseModel } from '../../src/text';
import { serializeUserModelSignals } from '../../src/text/health';
import { whereNamed } from '../../src/text/where-named';

vi.mock('../../src/library/full-library', () => ({ loadFullStandardLibrary: () => {}, preloadFullLibrary: async () => {} }));
vi.mock('../../src/library/standard-library', () => ({ loadCuratedLibrary: () => {} }));
import { useAppStore } from '../../src/ui/store';

const st = () => useAppStore.getState();
const load = (text: string): void => useAppStore.setState({ model: parseModel(text).model!, undoStack: [], redoStack: [], diagnostics: [], drive: { ...st().drive, notice: null } });
const written = (): string => serializeUserModelSignals(st().model).text;
const notice = (): string => st().drive.notice?.message ?? '';
const at = (path: string): string => { const [first, ...rest] = path.split('::'); let e = st().model.roots().find((r) => r.declaredName === first)!; for (const p of rest) e = st().model.children(e.id).find((c) => c.declaredName === p && c.attrs.refers !== true && c.attrs.byName !== true)!; return e.id; };
const renamed = (text: string, path: string, to: string): string => { load(text); st().updateElement(at(path), { declaredName: to }); return written(); };
const asSaved = (text: string): string => serializeUserModelSignals(parseModel(text).model!).text;

describe('a name that starts at the root', () => {
  const TEXT = 'attribute lim = 5.0;\npackage P { attribute lim = 1.0; part x { constraint c { $::lim > 4.0 } } }';
  it('is no name of the nearer feature', () => {
    expect(renamed(TEXT, 'P::lim', 'low')).toBe(asSaved(TEXT.replace('lim = 1.0', 'low = 1.0')));
    expect(notice()).toBe('');
  });
  it('follows the one it names, which says so when it goes', () => {
    expect(renamed(TEXT, 'lim', 'top')).toBe(asSaved(TEXT.replace('lim = 5.0', 'top = 5.0').replace('$::lim', '$::top')));
    expect(notice()).toBe('');
    load(TEXT);
    st().deleteElement(at('lim'));
    expect(notice()).toContain('names nothing now');
  });
  it('is found where it is used', () => {
    load(TEXT);
    const used = (path: string): number => whereNamed(st().model, at(path)).uses.length;
    expect([used('lim'), used('P::lim')]).toEqual([1, 0]);
  });
});

describe.each(['connect a.p to b.p', 'bind a.p = b.p', 'flow from a.p to b.p'])('`%s` in a special of what another connection joins', (inner) => {
  it.each(['before', 'after'])('goes on as the part it names is renamed, the other written %s it', (where) => {
    const other = '  connect h.a.p to h.b.p;';
    const text = (name: string): string => `package P { part def W { port p; } part def H { part ${name} : W; part b : W; } part h : H;\n${where === 'before' ? other.replace('.a', `.${name}`) : ''}\n part g :> h { ${inner.replace('a.p', `${name}.p`)}; }\n${where === 'after' ? other.replace('.a', `.${name}`) : ''} }`;
    expect(renamed(text('a'), 'P::H::a', 'left')).toBe(asSaved(text('left')));
    expect(notice()).toBe('');
  });
});

it.each([['private ', ''], ['', 'private ']])('the visibility of a framed concern stays its own: `%s`, `%s`', (one, two) => {
  const saved = asSaved(`package P { requirement def R { ${one}frame concern a1; ${two}frame concern a2; } }`).split('\n').map((l) => l.trim());
  expect(saved).toContain(`${one}frame concern a1;`);
  expect(saved).toContain(`${two}frame concern a2;`);
});

describe('a parameter of what a statement says by its name', () => {
  it.each([
    ['constraint def D { in x; x > 1.0 }', 'constraint c2 : D;', 'assert c2 { in x = n; }'],
    ['constraint def D { in x; x > 1.0 }', 'constraint c2 : D;', 'requirement r { require c2 { in x = n; } }'],
    ['action def D { in x; }', 'action work : D;', 'state s { do work { in x = n; } }'],
    ['use case def D { in x; }', 'use case u : D;', 'use case v { include u { in x = n; } }'],
  ])('%s %s %s', (def, use, says) => {
    const text = `package P { attribute n = 2.0; ${def} ${use} ${says} }`;
    expect(renamed(text, 'P::D::x', 'z')).toBe(asSaved(text.replace(/\bx\b/g, 'z')));
    expect(notice()).toBe('');
  });
});

it('a name that a sibling has already is told of', () => {
  renamed('package P { attribute a = 1.0; attribute b = 2.0; }', 'P::b', 'a');
  expect(notice()).toContain('`a`');
});
