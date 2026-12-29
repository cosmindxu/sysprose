/**
 * After a rename, a move or a deletion in the editor, the names in the texts of the model mean what they meant, or the page says
 * which do not. Where a text keeps an old name, one around it may have it, and a limit that is broken is then shown as kept.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ModelApi } from '../../src/api/sdk';
import { parseModel } from '../../src/text';
import { serializeUserModelSignals } from '../../src/text/health';
import { loadModelText } from '../../src/text/load';

vi.mock('../../src/library/full-library', () => ({ loadFullStandardLibrary: () => {}, preloadFullLibrary: async () => {} }));
vi.mock('../../src/library/standard-library', () => ({ loadCuratedLibrary: () => {} }));
import { flushRecompute, openText, useAppStore } from '../../src/ui/store';

const st = () => useAppStore.getState();
const id = (path: string): string => st().model.resolveQualifiedName(path)!.id;
const saved = (): string => serializeUserModelSignals(st().model).text.replace(/\s+/g, ' ').trim();
const notice = (): string => st().drive.notice?.message ?? '';
const load = (text: string): void => useAppStore.setState({ model: parseModel(text).model!, undoStack: [], redoStack: [], diagnostics: [], drive: { ...st().drive, notice: null } });
const rename = (path: string, declaredName: string): void => st().updateElement(id(path), { declaredName });
const results = (): string[] => new ModelApi(st().model).checkConstraints().map((c) => c.result);
beforeEach(() => load('package P { }'));

describe('a rename', () => {
  it('is written in the constraint that reads the feature, where one around it has the old name', () => {
    load('package P { attribute limit = 100.0; part def A { attribute limit = 5.0; attribute x = 50.0; assert constraint { x <= limit } } }');
    expect(results()).toEqual(['violated']);
    rename('P::A::limit', 'top');
    expect(saved()).toBe('package P { attribute limit = 100.0; part def A { attribute top = 5.0; attribute x = 50.0; assert constraint { x <= top } } }');
    expect(results()).toEqual(['violated']);
    expect(notice()).toBe('');
    st().undo();
    expect(saved()).toContain('{ x <= limit }');
  });
  it('is written in every text that says the name, and in no other', () => {
    load(`package P { attribute k = 9.0; calc def F { in k; return = k + 1.0; } part def A { attribute k = 1.0; attribute a = k + F(k = k); part s { attribute b = P::A::k; } }
      part def B :> A { attribute :>> k = 3.0; attribute d = k * 2.0; } part b : B; assert constraint { b.k + k == 12.0 } }`);
    rename('P::A::k', 'the k');
    const text = saved();
    for (const line of ["attribute 'the k' = 1.0;", "attribute a = 'the k' + F(k = 'the k');", "attribute b = P::A::'the k';", "attribute :>> 'the k' = 3.0;", "attribute d = 'the k' * 2.0;", "{ b.'the k' + k == 12.0 }", 'in k; return = k + 1.0;'])
      expect(text).toContain(line);
  });
  it('is written in guards, in what an action changes, sends and ends, and in what is said of the feature', () => {
    load(`package P { item def E; part m { attribute k := 0.0; port p; item e : E; action aa; action ac { assign k := k + 1.0; send e via p; perform aa; for i in 1..3 { assign k := i; } }
      state st { entry; then s0; state s0; state s1; transition t first s0 if k > 0.0 then s1; } comment about k /* the k */ } }`);
    rename('P::m::k', 'level');
    rename('P::m::e', 'one');
    rename('P::m::p', 'out p');
    rename('P::m::aa', 'bb');
    const text = saved();
    for (const line of ['assign level := level + 1.0;', "send one via 'out p';", 'perform bb;', 'assign level := i;', 'if level > 0.0 then', 'comment about level /* the k */']) expect(text).toContain(line);
  });
  it('to a name another text means otherwise is told', () => {
    load('package P { attribute top = 100.0; part def A { attribute limit = 5.0; attribute x = 50.0; assert constraint c { x <= top } } }');
    rename('P::A::limit', 'top');
    expect(notice()).toBe('This edit changed what a name means: `top` in P::A::c was P::top and is P::A::top now. Undo takes it back, or write there what is meant.');
  });
  it('of a use case is written where it is included', () => {
    load('package P { use case u1 { include u2; } use case u2; }');
    rename('P::u2', 'pay');
    expect(saved()).toBe('package P { use case u1 { include pay; } use case pay; }');
  });
});

describe('an import', () => {
  const T = 'package Lib { package Sub { part def T; } part def U; } package P { private import Lib::*; private import Lib::Sub::**; private import Lib::Sub::T; part t : T; }';
  it('follows a renamed package', async () => {
    load(T);
    rename('Lib', 'New lib');
    expect(saved()).toContain("private import 'New lib'::*; private import 'New lib'::Sub::**; private import 'New lib'::Sub::T;");
    expect((await loadModelText(saved())).report.diagnostics.filter((d) => d.severity !== 'info')).toEqual([]);
  });
  it('follows a moved one, and not another that takes the place of the first', () => {
    load(`${T} package Q { package Other { part def T; } }`);
    st().reparent(id('Lib::Sub'), id('Q'));
    rename('Q::Other', 'Lib');
    expect(saved()).toContain('private import Lib::*; private import Q::Sub::**; private import Q::Sub::T;');
  });
  it('is saved so whoever renamed the package', async () => {
    const { model } = await loadModelText(T);
    model!.update(model!.resolveQualifiedName('Lib')!.id, { declaredName: 'L2' });
    expect(serializeUserModelSignals(model!).text).toContain('private import L2::Sub::**;');
  });
});

describe('a move or a deletion that makes a name mean another feature', () => {
  const T = 'package P { attribute limit = 100.0; part def A { attribute limit = 5.0; attribute x = 50.0; assert constraint c { x <= limit } } part def B; }';
  it.each([
    ['a deletion', () => st().deleteElement(id('P::A::limit'))],
    ['a move', () => st().reparent(id('P::A::limit'), id('P::B'))],
    ['a move of several', () => st().reparentMany([id('P::A::limit')], id('P::B'))],
  ])('%s is told', (_, edit) => {
    load(T);
    edit();
    expect(notice()).toContain('`limit` in P::A::c was P::A::limit and is P::limit now');
    st().undo();
    expect(notice()).toBe('');
  });
  it('one that changes no meaning says nothing', () => {
    load(T);
    st().deleteElement(id('P::B'));
    expect(notice()).toBe('');
  });
});

describe('an edit over text that is typed and not applied', () => {
  const TEXT = 'package P { part def A { attribute limit = 5.0; } use case u1; use case u2; }';
  const typed = 'attribute limit = 5.0; attribute x = 50.0; assert constraint { x <= limit }';
  beforeEach(async () => {
    await openText(TEXT, 'sysml');
    flushRecompute();
    st().setTextBuffer(TEXT.replace('attribute limit = 5.0;', typed));
  });
  it('writes the new name in what was typed as well', () => {
    rename('P::A::limit', 'top');
    expect(saved()).toContain('attribute top = 5.0; attribute x = 50.0; assert constraint { x <= top }');
    expect(results()).toEqual(['violated']);
  });
  it('tells what a deletion leaves in what was typed', () => {
    st().deleteElement(id('P::A::limit'));
    expect(saved()).toContain('attribute x = 50.0; assert constraint { x <= limit }');
    expect(notice()).toContain('`limit` in P::A');
  });
  it('adds an include to it', () => {
    st().connect(id('P::u1'), id('P::u2'), 'IncludeUseCaseUsage');
    expect(saved()).toContain('x <= limit');
    expect(saved()).toContain('use case u1 { include u2; }');
  });
});
