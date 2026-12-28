/**
 * A value typed in the app is the element its text reads as.
 *
 * The Value box of Properties stored `3000 [kg]` whole, as one string, where the parser stores 3000 and `kg` apart:
 * the page then said "could not be evaluated" of a constraint the command line, over the very text the page showed,
 * called violated. Each case here holds the element the app leaves to the one its own exported text reads as.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import React from 'react';
import { Model } from '@core/index';

vi.mock('../../src/library/full-library', () => ({
  loadFullStandardLibrary: () => {},
  preloadFullLibrary: async () => {},
}));
vi.mock('../../src/library/standard-library', () => ({
  loadCuratedLibrary: () => {},
}));

import { flushRecompute, useAppStore } from '../../src/ui/store';
import { Properties } from '../../src/ui/panels/Properties';
import { ModelApi } from '../../src/api/sdk';
import { parseModel } from '@text/index';
import { exportModel } from '@persistence/index';
import { checkConstraints } from '@semantics/index';

const st = () => useAppStore.getState();

/** `mass` in a vehicle whose mass may not pass 2000; the model imports no units. */
const model = (value: string): string =>
  `package P {\n    part def Vehicle {\n        attribute mass : Real${value === '' ? '' : ` = ${value}`};\n        attribute k = 2;\n    }\n    part car : Vehicle;\n    requirement def MaxMass {\n        subject v : Vehicle;\n        require constraint { v.mass <= 2000 }\n    }\n    requirement maxMass : MaxMass;\n    satisfy maxMass by car;\n}\n`;

const massOf = (m: Model) => m.all().find((e) => e.declaredName === 'mass')!;
/** What the readers of a value go by. */
const held = (m: Model) => {
  const { value, unit, valueText } = massOf(m).attrs;
  return { value, unit, valueText };
};
const reread = () => parseModel(exportModel(st().model, 'sysml'));

function load(value: string): string {
  const { model: m } = parseModel(model(value));
  const id = massOf(m).id;
  useAppStore.setState({
    model: m,
    undoStack: [],
    redoStack: [],
    rev: 0,
    textDirty: false,
    selectionId: id,
    selectionIds: [id],
  });
  return id;
}

beforeEach(() => {
  useAppStore.setState({ model: new Model(), undoStack: [], redoStack: [], rev: 0 });
});
afterEach(cleanup);

/** What stands before, what is typed, and what the element then holds. */
const CASES: [string, string, { value: unknown; unit?: string; valueText?: string }][] = [
  ['1500', '3000 [kg]', { value: 3000, unit: 'kg' }],
  ['', '1 [t]', { value: 1, unit: 't' }],
  ['1500', '-2.50 [m / s]', { value: -2.5, unit: 'm/s', valueText: '-2.50' }],
  ['1500', "5 ['in']", { value: 5, unit: 'in' }],
  ['1500', '2500', { value: 2500 }],
  ['1500', '1e3', { value: 1000, valueText: '1e3' }],
  ['1500', '-2.5', { value: -2.5 }],
  ['1500', 'true', { value: true }],
  ['1500', '"heavy"', { value: '"heavy"' }],
  ['1500', 'k * 3', { value: 'k * 3' }],
  ['1500', 'k * 3 [kg]', { value: 'k * 3 [kg]' }],
  ['1500', '(k * 3) [kg]', { value: '(k * 3)', unit: 'kg' }],
  // A unit the element has stays where none is typed, and gives way to one that is.
  ['1200 [mm]', '900', { value: 900, unit: 'mm' }],
  ['1200 [mm]', '900 [mm]', { value: 900, unit: 'mm' }],
  ['1200 [mm]', '2 [m]', { value: 2, unit: 'm' }],
  ['1200 [mm]', 'k * 3', { value: 'k * 3 [mm]' }],
];

describe('a value typed in the app is the element its text reads as', () => {
  for (const [before, typed, want] of CASES) {
    const wanted = { value: want.value, unit: want.unit, valueText: want.valueText };
    it(`${typed} over ${before || 'no value'}`, () => {
      const id = load(before);
      st().setAttr(id, 'value', typed);
      const read = reread();
      expect(read.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      expect(held(st().model)).toEqual(wanted);
      expect(held(read.model), 'as its own text reads').toEqual(wanted);
      st().undo();
      expect(held(st().model), 'one Undo takes it back').toEqual(held(parseModel(model(before)).model));
    });

    it(`${typed} over ${before || 'no value'}, through the SDK`, () => {
      const { model: m } = parseModel(model(before));
      const api = new ModelApi(m);
      api.update(massOf(m).id, { attrs: { value: typed } });
      expect(held(m)).toEqual(wanted);
    });
  }

  it('a text the grammar does not read as one value is kept as typed', () => {
    for (const typed of ['1 +', '3000 [kg', '2; attribute q = 3', '2 parallel', '2 // note']) {
      const id = load('1500');
      st().setAttr(id, 'value', typed);
      expect(held(st().model), typed).toEqual({ value: typed, unit: undefined, valueText: undefined });
    }
  });

  it('an element the SDK creates with a value as text, and one given its parts', () => {
    const api = new ModelApi(new Model());
    const typed = api.create('AttributeUsage', { declaredName: 'a', attrs: { value: '3000 [kg]' } });
    expect(typed.attrs).toEqual({ value: 3000, unit: 'kg' });
    const parts = api.create('AttributeUsage', { declaredName: 'b', attrs: { value: '(k * 3)', unit: 'kg' } });
    expect(parts.attrs).toEqual({ value: '(k * 3)', unit: 'kg' });
  });

  it('the page judges the constraint as the command line does over the same text', () => {
    const id = load('1500');
    st().setAttr(id, 'value', '3000 [kg]');
    const results = (m: Model) => checkConstraints(m).map((c) => c.result);
    expect(results(reread().model)).toContain('violated');
    expect(results(st().model)).toEqual(results(reread().model));
  });
});

describe('the Value box shows what was typed in it', () => {
  const box = (view: ReturnType<typeof render>) => view.getByTestId('prop-value') as HTMLInputElement;
  const type = (view: ReturnType<typeof render>, text: string) => {
    fireEvent.change(box(view), { target: { value: text } });
    expect(box(view).value).toBe(text);
  };

  it('key by key, a unit and all, and a unit typed can be deleted again', () => {
    load('1500');
    const view = render(React.createElement(Properties));
    const whole = '3000 [kg]';
    for (let i = 1; i <= whole.length; i++) type(view, whole.slice(0, i));
    expect(held(st().model)).toEqual({ value: 3000, unit: 'kg', valueText: undefined });
    for (let i = whole.length - 1; i > 0; i--) type(view, whole.slice(0, i));
    expect(held(st().model)).toEqual({ value: 3, unit: undefined, valueText: undefined });
  });

  it('a unit the box does not show stays under what is typed', () => {
    load('1200 [mm]');
    const view = render(React.createElement(Properties));
    expect(box(view).value).toBe('1200');
    type(view, 'k');
    type(view, 'k * 3');
    type(view, 'k * 3 + 1');
    expect(held(st().model).value).toBe('k * 3 + 1 [mm]');
    type(view, '');
    type(view, '7');
    expect(held(st().model)).toEqual({ value: 7, unit: 'mm', valueText: undefined });
    type(view, '900 [m]');
    type(view, '900');
    expect(held(st().model)).toEqual({ value: 900, unit: 'mm', valueText: undefined });
  });

  it('and the model’s value once Undo or another edit has changed it', () => {
    const id = load('1500');
    const view = render(React.createElement(Properties));
    type(view, '3000 [kg]');
    React.act(() => st().undo());
    expect(box(view).value).toBe('1500');
    type(view, '2.50');
    React.act(() => st().setAttr(id, 'value', 7));
    expect(box(view).value).toBe('7');
  });
});

describe('an emptied Value box', () => {
  it.each(['attribute a = 3;', 'attribute a = 3 [kg];', 'attribute a default = 3 [kg];', 'attribute a := 3;'])('takes the value away: %s', async (text) => {
    st().setTextBuffer(`package P { ${text} }`);
    st().applyText();
    const id = st().model.all().find((e) => e.declaredName === 'a')!.id;
    st().setAttr(id, 'value', '');
    flushRecompute();
    expect(st().textBuffer).toMatch(/attribute a;/);
    st().undo();
    expect(st().model.get(id)!.attrs.value).toBe(3);
  });
});
