/**
 * After a rename, a move or a deletion in the editor, the names in the texts of the model mean what they meant, or the page says
 * which do not. Where a text keeps an old name, one around it may have it, and a limit that is broken is then shown as kept.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ModelApi } from '../../src/api/sdk';
import type { Model } from '../../src/core/index';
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
/** Each connection, binding, interface and flow, with how many ends it has. */
const connectionsOf = (model: Model): string[] => model.all().filter((e) => /^(?:Connection|Interface|Binding|Flow)/.test(e.eClass)).map((e) => `${e.eClass} ${e.source?.length ?? 0} ${e.target?.length ?? 0}`);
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

describe('a feature named in the path of a redefinition', () => {
  const T = `package P { part def W { attribute d : ScalarValues::Real default = 1.0; } part def C { part w : W; }
    part def D :> C { attribute :>> w.d = 5.0; assert constraint k { w.d <= 3 } } part c : C; part again :> c.w; part x : D; }`;
  it('has its new name there, and the value stays its own', () => {
    load(T);
    const before = results();
    rename('P::W::d', 'dia');
    expect(saved()).toContain('attribute :>> w.dia = 5.0; assert constraint k { w.dia <= 3 }');
    expect(results()).toEqual(before);
    expect(notice()).toBe('');
    rename('P::C::w', 'wheel');
    expect(saved()).toContain('attribute :>> wheel.dia = 5.0; assert constraint k { wheel.dia <= 3 }');
    expect(saved()).toContain('part again :> c.wheel;');
    st().undo();
    st().undo();
    expect(saved()).toContain('attribute :>> w.d = 5.0;');
  });
});

describe('a port that connections reach by a path', () => {
  const T = `package P { part def E { port p; port n { port m; } } part a : E; part b : E; part g { part e : E; } interface a.n.m to b.n.m;
    connect a.p to b.p; connect g.e.p to b.p; flow a.p to b.p; bind a.p = b.p; requirement r; satisfy r by a.p; package Q; }`;
  it('has its new name in each of them, and after the file is read again', () => {
    load(T);
    const [before, ends] = [saved(), connectionsOf(parseModel(T).model!)];
    rename('P::E::p', 'power');
    expect(saved()).toBe(before.replace(/\bp\b/g, 'power'));
    expect(notice()).toBe('');
    expect(connectionsOf(parseModel(saved()).model!)).toEqual(ends);
    rename('P::E::n', 'the net');
    expect(saved()).toContain("a.'the net'.m to b.'the net'.m");
  });
  it.each([
    ['deleted', () => st().deleteElement(id('P::E::p')), '`a.p` in P was P::E::p and names nothing now'],
    ['moved', () => st().reparent(id('P::E::p'), id('P::Q')), '`a.p` in P was P::E::p and names nothing now'],
  ])('%s, it is said that the ends name nothing', (_, edit, says) => {
    load(T);
    edit();
    expect(notice()).toContain(says);
  });
  it('is found on its part where that has moved', () => {
    load(T);
    st().reparent(id('P::a'), id('P::Q'));
    expect(saved()).toContain('satisfy r by Q::a.p;');
    expect(saved()).toContain('connect Q::a.p to b.p;');
    expect(notice()).toBe('');
  });
  it('stays the satisfier that is written, beside a connection of the same port', () => {
    load(T);
    expect(saved()).toContain('satisfy r by a.p;');
  });
});

describe('a feature that redefines one that is deleted', () => {
  const T = 'package P { part def A { attribute m default = 5.0; } part b : A { attribute :>> m = 9.0; } }';
  it('keeps the name its value is written with, and it is told', () => {
    load(T);
    st().deleteElement(id('P::A::m'));
    expect(saved()).toBe('package P { part def A; part b : A { attribute :>> m = 9.0; } }');
    expect(notice()).toContain('`m` in P::b was P::A::m and names nothing now');
    st().undo();
    expect(saved()).toContain('attribute m default = 5.0;');
  });
  it('redefines the one that takes its place', () => {
    load(T);
    st().deleteElement(id('P::A::m'));
    st().createElement('AttributeUsage', id('P::A'), 'm');
    const m = st().model;
    expect(m.relationshipsTo(id('P::A::m')).map((r) => r.eClass)).toEqual(['Redefinition']);
    expect(saved()).toContain('part b : A { attribute :>> m = 9.0; }');
  });
});

describe('an edit through the SDK', () => {
  const T = 'package P { attribute limit = 100.0; part def A { attribute limit = 5.0; attribute x = 50.0; assert constraint c { x <= limit } } }';
  beforeEach(async () => {
    // The SDK works on the model the store began with.
    useAppStore.setState({ model: st().api.model });
    await openText(T, 'sysml');
    flushRecompute();
  });
  it('has the names follow it as one in the app has', () => {
    st().api.update(id('P::A::limit'), { declaredName: 'top' });
    expect(saved()).toContain('{ x <= top }');
    expect(results()).toEqual(['violated']);
  });
  it('tells what a deletion leaves', () => {
    st().api.delete(id('P::A::limit'));
    expect(notice()).toContain('`limit` in P::A::c was P::A::limit and is P::limit now');
  });
  it('does in a commit of several, and tells what the others leave', () => {
    st().api.commit((api) => {
      api.update(id('P::A::x'), { declaredName: 'load' });
      api.delete(id('P::A::limit'));
    });
    expect(saved()).toContain('{ load <= limit }');
    expect(notice()).toContain('`limit` in P::A::c was P::A::limit and is P::limit now');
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
