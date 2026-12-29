/**
 * The model on screen is what the parser could read of a text with a syntax error.
 *
 * Apply takes that partial reading, as the guide says. Validate then took the parse error off the page, and Save and
 * Export stored the reading over the good copy with no word. For as long as the model is such a reading, the parse rows
 * stay through every analysis, Save stores nothing over the copy in this browser, and Save and Export say why.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import React from 'react';

vi.mock('../../src/library/full-library', () => ({
  loadFullStandardLibrary: () => {},
  preloadFullLibrary: async () => {},
}));
vi.mock('../../src/library/standard-library', () => ({
  loadCuratedLibrary: () => {},
}));

import { browserDirty, flushRecompute, useAppStore, whenLibrarySettled } from '../../src/ui/store';
import { DRIVE_MESSAGES } from '../../src/ui/store.drive';
import { runExportJson, runExportSysml, runSave } from '../../src/ui/commands';
import { TextEditor } from '../../src/ui/panels/TextEditor';
import { DriveStrip } from '../../src/ui/panels/DriveStrip';

const st = () => useAppStore.getState();

const GOOD = `package Plant {
    part def Valve {
        attribute maxPressure = 16;
    }
    part def Vessel;
    part vessel : Vessel;
}
`;
/** A number changed, and the brace that closes Valve gone: Vessel is read inside Valve. */
const BAD = GOOD.replace('= 16;\n    }', '= 25;');

const parseErrors = () => st().diagnostics.filter((d) => d.ruleId === 'parse' && d.severity === 'error');
const note = () => st().drive.notice?.message ?? null;
const ownerOf = (name: string) => {
  const el = st().model.all().find((e) => e.declaredName === name);
  return el?.ownerId ? st().model.get(el.ownerId)?.declaredName : undefined;
};
const idOf = (name: string) => st().model.all().find((e) => e.declaredName === name)!.id;
const apply = async (text: string): Promise<void> => {
  st().setTextBuffer(text);
  st().applyText();
  await whenLibrarySettled();
};
/** Where Vessel stands in the project this browser holds. */
const stored = async (name = 'Plant'): Promise<string> => {
  await st().loadProject(name);
  await whenLibrarySettled();
  return ownerOf('Vessel') ?? '(top)';
};

let quiet: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  quiet = vi.spyOn(console, 'error').mockImplementation(() => {}); // jsdom downloads no file
  localStorage.clear();
  st().newProject('Plant');
  useAppStore.setState((s) => ({ undoStack: [], redoStack: [], drive: { ...s.drive, notice: null, prompt: null, file: null } }));
  await apply(GOOD);
  await runSave();
  expect(note()).toBeNull();
});
afterEach(() => {
  cleanup();
  quiet.mockRestore();
});

describe('a model read from a text with a syntax error', () => {
  const ANALYSES: [string, () => void][] = [
    ['Validate', () => st().runValidation()],
    ['Check', () => st().runConstraintCheck()],
    ['Solve', () => st().solveParametric()],
    ['Simulate', () => st().simulate()],
  ];
  for (const [name, run] of ANALYSES) {
    it(`${name} keeps the parse error in Problems and under the editor`, async () => {
      await apply(BAD);
      const rows = parseErrors();
      expect(rows).not.toEqual([]);
      run();
      await vi.waitFor(() => expect(st().analysisRunning).toBeNull());
      expect(parseErrors()).toEqual(rows);
      run();
      await vi.waitFor(() => expect(st().analysisRunning).toBeNull());
      expect(parseErrors(), 'listed once').toEqual(rows);
      const view = render(React.createElement(TextEditor));
      expect(view.getByTestId('text-editor-diags').textContent).toContain(rows[0]!.message);
    });
  }

  it('Save leaves the good copy in this browser, says why, and the work still reads unsaved', async () => {
    await apply(BAD);
    expect(ownerOf('Vessel'), 'Apply takes the reading, as before').toBe('Valve');
    st().runValidation();
    await runSave();
    expect(note()).toBe(DRIVE_MESSAGES.readingNotSaved(parseErrors()[0]!.range!.start.line));
    expect(note()).toMatch(/^Not saved in this browser: the model is only what could be read of a text with a syntax error at line \d+\./);
    expect(browserDirty(st())).toBe(true);
    expect(await stored()).toBe('Plant');
  });

  it('Save says it beside a notice that stands, once', async () => {
    await apply(BAD);
    useAppStore.setState((s) => ({ drive: { ...s.drive, notice: { kind: 'error', message: 'Something else.', retryable: false } } }));
    await runSave();
    await runSave();
    expect(note()).toMatch(/^Something else\. Not saved in this browser: [^]*$/);
    expect(note()!.split('Not saved').length).toBe(2);
  });

  it('Export writes the reading and says what it is, in every format', async () => {
    await apply(BAD);
    for (const write of [() => runExportSysml(), () => runExportJson('model-json'), () => runExportJson('api-json')]) {
      useAppStore.setState((s) => ({ drive: { ...s.drive, notice: null } }));
      expect(write()).toContain('Vessel');
      expect(note()).toMatch(/^Exported, but the model is only what could be read of a text with a syntax error at line \d+\./);
    }
  });

  it('an edit does not make it a good model; applying the text of what was read does', async () => {
    await apply(BAD);
    st().setAttr(idOf('maxPressure'), 'value', 30);
    flushRecompute();
    expect(st().textBuffer, 'the Text view now holds the model’s own text').toContain('= 30;');
    await runSave();
    expect(note()).toMatch(/^Not saved in this browser: /);
    st().applyText();
    await whenLibrarySettled();
    await runSave();
    expect(note(), 'the next save that holds the model takes the note down').toBeNull();
    expect(await stored()).toBe('Valve');
  });

  it('text with an error typed over it is not the reason given: the model is', async () => {
    await apply(BAD);
    st().setTextBuffer(`${BAD}\n}}`);
    await runSave();
    expect(note()).toMatch(/^Not saved in this browser: /);
    runExportSysml();
    expect(note()).toMatch(/^Exported, but the model is only /);
  });

  it('Undo ends it, and Redo brings it back', async () => {
    await apply(BAD);
    st().undo();
    expect(ownerOf('Vessel')).toBe('Plant');
    st().runValidation();
    expect(parseErrors()).toEqual([]);
    await runSave();
    expect(note()).toBeNull();
    st().redo();
    await runSave();
    expect(note()).toMatch(/^Not saved in this browser: /);
    // An edit's Undo leaves the reading it was made on.
    st().createElement('PartDefinition', null, 'Extra');
    st().undo();
    useAppStore.setState((s) => ({ drive: { ...s.drive, notice: null } }));
    await runSave();
    expect(note()).toMatch(/^Not saved in this browser: /);
  });

  const ENDS: [string, () => void | Promise<void>][] = [
    ['a corrected text applied', () => apply(GOOD.replace('16', '25'))],
    ['a corrected text typed, which Save applies', () => st().setTextBuffer(GOOD.replace('16', '25'))],
    ['New', () => st().newProject('Fresh')],
    ['Open', () => st().loadProject('Plant')],
  ];
  for (const [name, end] of ENDS) {
    it(`${name} ends it`, async () => {
      await apply(BAD);
      await end();
      await runSave();
      expect(note()).toBeNull();
      st().runValidation();
      expect(parseErrors()).toEqual([]);
      runExportSysml();
      expect(note()).toBeNull();
      expect(browserDirty(st())).toBe(false);
    });
  }

  it('a text that leaves no element at all is one too', async () => {
    await apply('}{ ;;');
    await runSave();
    expect(note()).toMatch(/^Not saved in this browser: /);
    expect(await stored()).toBe('Plant');
  });

  it('an imported file with a syntax error is one too', async () => {
    st().importModel(BAD, 'sysml');
    await whenLibrarySettled();
    const rows = parseErrors();
    expect(rows).not.toEqual([]);
    st().runValidation();
    expect(parseErrors()).toEqual(rows);
    await runSave();
    expect(note()).toMatch(/^Not saved in this browser: /);
    expect(await stored()).toBe('Plant');
  });

  it('the question before New cannot be answered with a save of it', async () => {
    await apply(BAD);
    const run = vi.fn();
    st().driveGuard('New', 'dirty', run);
    const view = render(React.createElement(DriveStrip));
    expect((view.getByTestId('guard-save') as HTMLButtonElement).disabled).toBe(true);
    await st().driveRunPending('save');
    expect(run).not.toHaveBeenCalled();
    expect(st().drive.prompt).toEqual({ kind: 'guard', label: 'New', variant: 'browser', refused: false });
    expect(await stored()).toBe('Plant');
  });
});

describe('a partial reading kept in Versions', () => {
  it('is one still after a branch switch puts it back, and Save keeps the good copy', async () => {
    await apply(GOOD);
    await runSave();
    await apply(BAD);
    st().commitVersion('with a fault');
    expect(browserDirty(st()), 'the text it was read from is held nowhere').toBe(true);
    const first = st().currentBranchId;
    st().createBranchCmd('other');
    st().switchBranch(first);
    await whenLibrarySettled();
    expect(ownerOf('Vessel')).toBe('Valve');
    await runSave();
    expect(note()).not.toBeNull();
    expect(await stored()).toBe('Plant');
  });
  it('and a good commit after it is none', async () => {
    await apply(BAD);
    st().commitVersion('with a fault');
    await apply(GOOD);
    st().commitVersion('mended');
    const first = st().currentBranchId;
    st().createBranchCmd('other');
    st().switchBranch(first);
    await whenLibrarySettled();
    await runSave();
    expect(await stored()).toBe('Plant');
  });
});
