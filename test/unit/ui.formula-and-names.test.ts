/** The fields a person reaches without a mouse, and the one that writes what a check reads (review of 2026-12-28). */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/library/full-library', () => ({ loadFullStandardLibrary: () => {}, preloadFullLibrary: async () => {} }));
vi.mock('../../src/library/standard-library', () => ({ loadCuratedLibrary: () => {} }));

import { createElement } from 'react';
import { fireEvent, render } from '@testing-library/react';
import { flushRecompute, openText, useAppStore } from '../../src/ui/store';
import { BottomPanel } from '../../src/ui/panels/BottomPanel';
import { Properties } from '../../src/ui/panels/Properties';
import { TextEditor } from '../../src/ui/panels/TextEditor';

const st = () => useAppStore.getState();
const idOf = (name: string) => st().model.all().find((e) => e.declaredName === name && e.attrs.isLibrary !== true)!.id;

beforeEach(async () => {
  await openText('package P {\n    requirement r {\n        attribute m = 5.0;\n    }\n}\n', 'sysml');
  flushRecompute();
});

describe('a constraint made with the buttons', () => {
  it('its Formula is what the checks read: the requirement is judged', async () => {
    const id = st().createElement('ConstraintUsage', idOf('r'), 'limit');
    st().select(id);
    const panel = render(createElement(Properties));
    const box = panel.getByLabelText('Formula') as HTMLInputElement;
    expect(panel.queryByTestId('prop-value'), 'no field writes what no check reads').toBeNull();
    fireEvent.change(box, { target: { value: 'm < 4.0' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    flushRecompute();
    expect(st().model.get(id)!.attrs).toMatchObject({ expression: 'm < 4.0' });
    expect(st().textBuffer).toMatch(/constraint limit \{\s*m < 4\.0\s*\}/);
    st().runValidation();
    await vi.waitFor(() => expect(st().analysisRunning).toBeNull());
    expect(st().diagnostics.some((d) => d.message.includes('Constraint violated: m < 4.0'))).toBe(true);

    // Not one expression: kept in the box, not applied, and said.
    for (const wrong of ['m <', 'm < 4.0 } part def X { ', 'attribute n = 1;']) {
      fireEvent.change(box, { target: { value: wrong } });
      fireEvent.keyDown(box, { key: 'Enter' });
      expect(panel.getByTestId('prop-formula-refusal').textContent).toContain('Not applied');
      expect(box.value).toBe(wrong);
      expect(st().model.get(id)!.attrs.expression).toBe('m < 4.0');
    }
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(st().model.get(id)!.attrs.expression).toBeUndefined();
    panel.unmount();
  });

  it('one whose condition the text writes as a value shows it, and says that no check reads it', async () => {
    await openText('package P {\n    part p {\n        attribute m = 5.0;\n        constraint c = m < 4.0;\n    }\n}\n', 'sysml');
    st().select(idOf('c'));
    const panel = render(createElement(Properties));
    expect((panel.getByLabelText('Value') as HTMLInputElement).value).toBe('m < 4.0');
    expect(panel.getByTestId('prop-value-unread').textContent).toContain('No check reads');
    panel.unmount();
  });

  it('an actor has a value and no Formula: it is no condition', async () => {
    await openText('package P {\n    part pilot;\n    use case fly { actor driver = pilot; }\n}\n', 'sysml');
    st().select(idOf('driver'));
    const panel = render(createElement(Properties));
    expect((panel.getByLabelText('Value') as HTMLInputElement).value).toBe('pilot');
    expect(panel.queryByTestId('prop-value-unread')).toBeNull();
    expect(panel.queryByTestId('prop-formula')).toBeNull();
    panel.unmount();
  });
});

describe('without a mouse, and with a screen reader', () => {
  it('every field of Properties and the text editor have a name', async () => {
    await openText('package P {\n    part def A;\n    port def D;\n    part p : A { port q : D; }\n    requirement r { doc /* t */ }\n    constraint c { 1.0 < 2.0 }\n    state def S { state a; state b; transition t first a then b; }\n}\n', 'sysml');
    for (const name of ['P', 'A', 'p', 'q', 'r', 'c', 't']) {
      st().select(idOf(name));
      const panel = render(createElement(Properties));
      const unnamed = [...panel.container.querySelectorAll<HTMLInputElement>('input, select, textarea')]
        .filter((f) => (f.labels?.length ?? 0) === 0 && !f.getAttribute('aria-label'))
        .map((f) => f.dataset.testid ?? f.outerHTML);
      expect(unnamed, name).toEqual([]);
      panel.unmount();
    }
    const editor = render(createElement(TextEditor));
    expect(editor.getByLabelText('The model as text')).toBe(editor.getByTestId('text-editor'));
    editor.unmount();
  });

  it('a row of Problems is reached by keyboard, and Enter selects its element', async () => {
    const id = idOf('r');
    useAppStore.setState({
      selectionId: null,
      selectionIds: [],
      diagnostics: [
        { id: 'one', ruleId: 'x', severity: 'warning', message: 'first', elementId: id },
        { id: 'two', ruleId: 'x', severity: 'warning', message: 'second', elementId: idOf('m') },
      ],
    });
    const panel = render(createElement(BottomPanel));
    fireEvent.click(panel.getByTestId('tab-problems'));
    const [first, second] = panel.getAllByTestId('problem-row');
    expect(first!.tabIndex).toBe(0);
    first!.focus();
    fireEvent.keyDown(first!, { key: 'Enter' });
    expect(st().selectionId).toBe(id);
    fireEvent.keyDown(first!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second!, { key: ' ' });
    expect(st().selectionId).toBe(idOf('m'));
    panel.unmount();
  });
});
