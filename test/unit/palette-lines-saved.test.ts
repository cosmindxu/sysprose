/**
 * A line drawn with the palette is what the file says of it: Bind is `bind l = k;` and Include is `include u2;` in the use
 * case it is drawn from, and both are the same line in the diagram once the file is read again.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { serializeUserModelSignals } from '../../src/text/health';
import { parseModel } from '../../src/text';
import { loadModelText } from '../../src/text/load';
import { buildDiagram } from '../../src/diagram';

vi.mock('../../src/library/full-library', () => ({ loadFullStandardLibrary: () => {}, preloadFullLibrary: async () => {} }));
vi.mock('../../src/library/standard-library', () => ({ loadCuratedLibrary: () => {} }));
import { useAppStore } from '../../src/ui/store';
import { linesFor } from '../../src/ui/panels/Palette';

const st = () => useAppStore.getState();
const id = (path: string): string => st().model.resolveQualifiedName(path)!.id;
const saved = (): string => serializeUserModelSignals(st().model).text.replace(/\s+/g, ' ').trim();
const load = (text: string): void => useAppStore.setState({ model: parseModel(text).model!, undoStack: [], redoStack: [], diagnostics: [] });
const draw = (text: string, from: string, to: string, kind: string): string => {
  load(text);
  return st().connect(id(from), id(to), kind);
};
beforeEach(() => load('package P { }'));

describe('Bind', () => {
  it.each([
    ['package P { part a { attribute l; attribute k; } }', 'P::a::l', 'P::a::k', 'package P { part a { attribute l; attribute k; bind l = k; } }'],
    ['package P { part a { attribute l; } part b { attribute k; } }', 'P::a::l', 'P::b::k', 'package P { part a { attribute l; } part b { attribute k; } bind a.l = b.k; }'],
  ])('%s', async (text, from, to, want) => {
    draw(text, from, to, linesFor('parametric').Bind!);
    expect(saved()).toBe(want);
    const again = (await loadModelText(saved())).model!;
    const bind = again.ofKind('BindingConnectorAsUsage').filter((e) => e.attrs.isLibrary !== true);
    expect(bind.map((b) => [b.source, b.target].map((x) => again.get(x![0]!)!.declaredName))).toEqual([[from.split('::').at(-1), to.split('::').at(-1)]]);
  });
});

describe('Include', () => {
  const lines = (model: any): string[] => buildDiagram(model, 'case').edges.filter((e: any) => e.kind === 'include').map((e: any) => `${model.qualifiedName(e.source)} -> ${model.qualifiedName(e.target)}`);
  it.each([
    ['package P { use case u1; use case u2; }', 'P::u1', 'P::u2', 'package P { use case u1 { include u2; } use case u2; }'],
    ['package P { use case u1; package Q { use case u2; } }', 'P::u1', 'P::Q::u2', 'package P { use case u1 { include P::Q::u2; } package Q { use case u2; } }'],
    ["package P { use case u1; use case 'take a.b'; }", 'P::u1', 'P::take a.b', "package P { use case u1 { include 'take a.b'; } use case 'take a.b'; }"],
    ['package P { use case def U; use case u2; }', 'P::U', 'P::u2', 'package P { use case def U { include u2; } use case u2; }'],
  ])('%s', async (text, from, to, want) => {
    draw(text, from, to, linesFor('case').Include!);
    expect(saved()).toBe(want);
    expect(lines(st().model)).toEqual([`${from} -> ${to}`]);
    const again = await loadModelText(saved());
    expect(again.report.diagnostics.filter((d) => d.severity !== 'info')).toEqual([]);
    expect(lines(again.model)).toEqual([`${from} -> ${to}`]);
  });
  it('of a definition is a use case of its type', async () => {
    draw('package P { use case u1; use case def D; }', 'P::u1', 'P::D', linesFor('case').Include!);
    expect(saved()).toBe('package P { use case u1 { include use case : D; } use case def D; }');
  });
  it('is one step of undo', () => {
    draw('package P { use case u1; use case u2; }', 'P::u1', 'P::u2', linesFor('case').Include!);
    st().undo();
    expect(saved()).toBe('package P { use case u1; use case u2; }');
  });
});
