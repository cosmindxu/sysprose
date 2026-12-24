/**
 * The Problems tab names the class of each finding and filters by it, and never
 * lets the filter pass for a clean model: what it hides is counted, an error it
 * hides is named, and the tab's own count is of everything.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

// As in store.reducers.test: no library merge behind the singleton store.
vi.mock('../../src/library/full-library', () => ({
  loadFullStandardLibrary: () => {},
  preloadFullLibrary: async () => {},
}));
vi.mock('../../src/library/standard-library', () => ({
  loadCuratedLibrary: () => {},
}));

import { useAppStore } from '../../src/ui/store';
import { BottomPanel } from '../../src/ui/panels/BottomPanel';
import type { Diagnostic } from '@validation/index';

const at = (offset: number) => ({ line: 1, column: offset + 1, offset });

const FINDINGS: Diagnostic[] = [
  { id: 'r#0', ruleId: 'requirement-subject', severity: 'info', message: 'no subject', code: 'validation/requirement-subject' },
  { id: 'c#0', ruleId: 'constraint-violation', severity: 'warning', message: 'too heavy', code: 'validation/constraint-violation' },
  { id: 'd#0', ruleId: 'duplicate-name', severity: 'error', message: 'twice', code: 'validation/duplicate-name' },
  { id: 'd#1', ruleId: 'duplicate-name', severity: 'warning', message: 'again', code: 'validation/duplicate-name' },
];

const setFindings = (diagnostics: Diagnostic[]) => act(() => useAppStore.setState({ diagnostics }));
const toggle = (c: string) => screen.getByRole('button', { name: new RegExp(`^${c} \\d+ finding`) });
const listed = () => screen.queryAllByTestId('problem-row').map((r) => r.querySelector('.problem-msg')!.textContent);

beforeEach(() => {
  useAppStore.setState({ diagnostics: FINDINGS });
});

describe('the Problems tab, by class', () => {
  it('names the class of each row, most severe first, and shows all four classes with their counts', () => {
    render(React.createElement(BottomPanel));
    expect(listed()).toEqual(['twice', 'too heavy', 'again', 'no subject']);
    expect(screen.getAllByTestId('problem-concern').map((e) => e.textContent)).toEqual(['language', 'design', 'language', 'method']);
    const group = screen.getByRole('group', { name: 'Show findings about' });
    const buttons = within(group).getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['language 2 findings', 'method 1 finding', 'design 1 finding', 'tool 0 findings']);
    expect(buttons.every((b) => b.getAttribute('aria-pressed') === 'true')).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('');
    expect(screen.queryByTestId('problems-show-all')).toBeNull();
  });

  it('says how many findings are hidden and names a hidden error, and leaves the store and the tab count alone', async () => {
    const user = userEvent.setup();
    render(React.createElement(BottomPanel));
    await user.click(toggle('method'));
    expect(listed()).toEqual(['twice', 'too heavy', 'again']);
    expect(screen.getByRole('status').textContent).toBe('1 of 4 findings hidden by the filter');

    await user.click(toggle('language'));
    expect(toggle('language').getAttribute('aria-pressed')).toBe('false');
    expect(listed()).toEqual(['too heavy']);
    expect(screen.getByRole('status').textContent).toBe('3 of 4 findings hidden by the filter, including 1 error (language)');
    expect(screen.getByTestId('tab-problems').textContent).toBe('Problems (4)');
    expect(useAppStore.getState().diagnostics).toBe(FINDINGS);
  });

  it('an empty filtered list does not read as no problems, and a clean model does whatever the filter', async () => {
    const user = userEvent.setup();
    render(React.createElement(BottomPanel));
    for (const c of ['language', 'method', 'design']) await user.click(toggle(c));
    expect(listed()).toEqual([]);
    expect(screen.queryByText('No problems detected.')).toBeNull();
    expect(screen.getByTestId('problems-all-hidden').textContent).toContain('4 findings, all hidden');

    setFindings([]);
    expect(screen.getByText('No problems detected.')).toBeTruthy();
    expect(screen.queryByTestId('problems-all-hidden')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('');
    // New findings meet the same filter, and are said to be hidden.
    setFindings(FINDINGS);
    expect(screen.getByRole('status').textContent).toContain('4 of 4 findings hidden');
  });

  it('works from the keyboard, and Show all leaves the focus on the filter', async () => {
    const user = userEvent.setup();
    render(React.createElement(BottomPanel));
    act(() => toggle('design').focus());
    await user.keyboard(' ');
    expect(toggle('design').getAttribute('aria-pressed')).toBe('false');
    act(() => screen.getByTestId('problems-show-all').focus());
    await user.keyboard('{Enter}');
    expect(listed()).toHaveLength(4);
    expect(document.activeElement).toBe(toggle('language'));
  });

  it('keeps the filter while another tab is open, and starts afresh with the panel', async () => {
    const user = userEvent.setup();
    const first = render(React.createElement(BottomPanel));
    await user.click(toggle('language'));
    await user.click(screen.getByTestId('tab-checks'));
    await user.click(screen.getByTestId('tab-problems'));
    expect(toggle('language').getAttribute('aria-pressed')).toBe('false');
    first.unmount();
    render(React.createElement(BottomPanel));
    expect(toggle('language').getAttribute('aria-pressed')).toBe('true');
  });

  it('sorts the findings of one text together: a syntax error after a notation the tool does not read is about the tool', () => {
    useAppStore.setState({
      diagnostics: [
        { id: 'parse#0', ruleId: 'parse', severity: 'error', message: 'stopped', code: 'parse/mismatched-token', range: { start: at(20), end: at(21) } },
        { id: 'parse#1', ruleId: 'parse', severity: 'error', message: 'not read', code: 'mapper/notation-not-read', range: { start: at(10), end: at(12) } },
      ],
    });
    render(React.createElement(BottomPanel));
    expect(screen.getAllByTestId('problem-concern').map((e) => e.textContent)).toEqual(['tool', 'tool']);
  });
});
