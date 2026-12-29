/**
 * Work replaced without a word (review of 2026-12-28, the app in a real browser): Save over another project or another
 * tab's version, Undo and structure edits over typed text, an Apply over a change made since, a save to Google Drive over
 * one that came between. Each is run here through the store, as the app's buttons run it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/library/full-library', () => ({ loadFullStandardLibrary: () => {}, preloadFullLibrary: async () => {} }));
vi.mock('../../src/library/standard-library', () => ({ loadCuratedLibrary: () => {} }));

import { createElement } from 'react';
import { render } from '@testing-library/react';
import { FakeDriveAuth, InMemoryDriveGateway, createDefaultStore } from '@persistence/index';
import {
  DRIVE_MESSAGES,
  applyTypedText,
  flushRecompute,
  initialDriveState,
  openText,
  setDriveServices,
  useAppStore,
  whenLibrarySettled,
} from '../../src/ui/store';
import { commandById } from '../../src/ui/commands';
import { DriveStrip } from '../../src/ui/panels/DriveStrip';
import { SaveState } from '../../src/ui/panels/SaveState';

const st = () => useAppStore.getState();
const store = createDefaultStore();
const mine = () => st().model.all().filter((e) => e.attrs.isLibrary !== true);
const names = () => mine().map((e) => e.declaredName).filter(Boolean);
const idOf = (name: string) => mine().find((e) => e.declaredName === name)!.id;
const storedNames = async (project: string) => (await store.loadProject(project))?.elements.map((e) => e.declaredName).filter(Boolean);
const press = async (id: string) => {
  await commandById(id)!.run();
  await vi.waitFor(() => expect(st().drive.busy).toBeNull());
};
const question = () => st().drive.prompt;

beforeEach(async () => {
  await whenLibrarySettled();
  localStorage.clear();
  useAppStore.setState({ drive: { ...initialDriveState, configStatus: 'absent' } });
  st().newProject();
  flushRecompute();
  useAppStore.setState({ undoStack: [], redoStack: [] });
});

describe('Save in this browser', () => {
  it('asks before it replaces another project of the same name; the answer keeps both, or replaces it', async () => {
    st().createElement('PartDefinition', mine()[0]!.id, 'First');
    await press('tb-save');
    expect(await storedNames('NewModel')).toEqual(['NewModel', 'First']);

    // Another draft: it has the same name, as every new one.
    st().newProject();
    st().createElement('PartDefinition', mine()[0]!.id, 'Second');
    await press('tb-save');
    expect(await storedNames('NewModel'), 'the first draft is still there').toEqual(['NewModel', 'First']);
    expect(question()).toMatchObject({ kind: 'save-over', name: 'NewModel', why: 'other', suggested: 'NewModel 2' });

    const strip = render(createElement(DriveStrip));
    try {
      expect(strip.container.textContent).toContain(DRIVE_MESSAGES.saveOver('NewModel', 'other'));
      expect((strip.getByTestId('save-over-name') as HTMLInputElement).value).toBe('NewModel 2');
    } finally {
      strip.unmount();
    }
    await st().answerSaveOver('rename', 'NewModel 2');
    expect(await storedNames('NewModel')).toEqual(['NewModel', 'First']);
    expect(await storedNames('NewModel 2')).toEqual(['NewModel', 'Second']);
    expect(st().projectName).toBe('NewModel 2');

    // Its own copy is replaced without a question.
    st().createElement('PartDefinition', mine()[0]!.id, 'Third');
    await press('tb-save');
    expect(question()).toBeNull();
    expect(await storedNames('NewModel 2')).toEqual(['NewModel', 'Second', 'Third']);
  });

  it('asks before it puts this page’s version over one another tab saved since', async () => {
    await press('tb-save');
    // The other tab: it opened the same project, added a part and saved.
    const theirs = (await store.loadProject('NewModel'))!;
    await store.saveProject('NewModel', { ...theirs, elements: [...theirs.elements, { ...theirs.elements[0]!, id: 'tab2', declaredName: 'FromTab2', ownerId: null }], meta: { ...theirs.meta, savedStamp: 'tab-2' } });
    st().createElement('PartDefinition', mine()[0]!.id, 'FromTab1');
    await press('tb-save');
    expect(await storedNames('NewModel')).toContain('FromTab2');
    expect(question()).toMatchObject({ kind: 'save-over', name: 'NewModel', why: 'changed' });
    await st().answerSaveOver('replace');
    expect(await storedNames('NewModel')).toEqual(['NewModel', 'FromTab1']);
    expect(question()).toBeNull();
  });

  it('a command that waits for the save goes on after the answer, and not when nothing is saved', async () => {
    await press('tb-save');
    st().newProject();
    st().createElement('PartDefinition', mine()[0]!.id, 'Second');
    const run = vi.fn();
    st().driveGuard('New', 'dirty', run);
    await st().driveRunPending('save');
    expect(run, 'nothing is stored yet').not.toHaveBeenCalled();
    expect(question()?.kind).toBe('save-over');
    await st().answerSaveOver('cancel');
    expect(run).not.toHaveBeenCalled();
    st().driveGuard('New', 'dirty', run);
    await st().driveRunPending('save');
    await st().answerSaveOver('rename', 'Second');
    expect(run).toHaveBeenCalledTimes(1);
    expect(await storedNames('Second')).toEqual(['NewModel', 'Second']);
  });

  it('says so when the browser refuses to store the project, with or without Google Drive', async () => {
    const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      st().createElement('PartDefinition', mine()[0]!.id, 'Lost');
      await press('tb-save');
      expect(st().drive.notice?.message).toBe(DRIVE_MESSAGES.browserNotSaved);
    } finally {
      refuse.mockRestore();
      warn.mockRestore();
    }
  });

  it('a word above the canvas says whether the model is saved, and where', async () => {
    const shown = () => {
      const view = render(createElement(SaveState));
      const text = view.getByTestId('save-state').textContent;
      view.unmount();
      return text;
    };
    expect(shown()).toBe('Not saved');
    st().createElement('PartDefinition', mine()[0]!.id, 'Edited');
    flushRecompute();
    expect(shown()).toBe('Unsaved changes');
    await press('tb-save');
    expect(shown()).toBe('Saved in this browser');
    st().setTextBuffer(`${st().textBuffer}// more\n`);
    expect(shown(), 'typed text counts').toBe('Unsaved changes');
  });
});

describe('text typed in the Text view and not applied', () => {
  const START = 'package P {\n    part def A;\n    part def B;\n}\n';
  beforeEach(async () => {
    await openText(START, 'sysml');
    flushRecompute();
    useAppStore.setState({ undoStack: [], redoStack: [] });
  });
  const typed = START.replace('part def B;', 'part def B;\n    part def Typed;');

  it('Undo takes the typing out, not a step of the model, and Redo brings it back', () => {
    st().createElement('PartDefinition', idOf('P'), 'C');
    flushRecompute();
    const text = st().textBuffer.replace('part def B;', 'part def B;\n    part def Typed;');
    st().setTextBuffer(text);
    st().undo();
    expect(names(), 'the model stays').toEqual(['P', 'A', 'B', 'C']);
    expect(st().textBuffer).not.toContain('Typed');
    expect(st().drive.notice?.message).toBe(DRIVE_MESSAGES.typingUndone);
    st().redo();
    expect(st().textBuffer).toBe(text);
    expect(st().textDirty).toBe(true);
    st().undo();
    st().undo();
    expect(names(), 'the next Undo is the step before').toEqual(['P', 'A', 'B']);
  });

  it.each([
    ['a box placed', () => st().createElement('PartDefinition', idOf('P'), 'Box'), ['P', 'A', 'B', 'Typed', 'Box']],
    ['an element deleted', () => st().deleteElement(idOf('A')), ['P', 'B', 'Typed']],
    ['an element moved', () => st().reparent(idOf('B'), idOf('A')), ['P', 'A', 'B', 'Typed']],
    ['an element duplicated', () => st().duplicateElement(idOf('A')), null],
  ] as const)('%s keeps the typed text: it goes into the model first', (_what, act, after) => {
    st().setTextBuffer(typed);
    act();
    flushRecompute();
    expect(st().textBuffer).toContain('part def Typed');
    expect(names()).toContain('Typed');
    if (after) expect([...names()].sort()).toEqual([...after].sort());
  });

  it('a text with a syntax error stays as typed over a structure edit, and over a change in Properties', () => {
    const faulted = START.replace('part def B;', 'part def B;\n    blok bad;');
    st().setTextBuffer(faulted);
    st().createElement('PartDefinition', idOf('P'), 'Box');
    st().setAttr(idOf('A'), 'multiplicity', '2');
    flushRecompute();
    expect(st().textBuffer).toBe(faulted);
    expect(names()).toContain('Box');
  });

  it('an Apply that takes back a change made since the typing began says so', () => {
    st().setTextBuffer(START.replace('part def B;', 'part def B;\n    blok bad;'));
    st().updateElement(idOf('A'), { declaredName: 'Renamed' });
    flushRecompute();
    // The error mended, and applied: the text wins.
    st().setTextBuffer(typed);
    applyTypedText();
    expect(names()).toEqual(['P', 'A', 'B', 'Typed']);
    expect(st().drive.notice?.message).toBe(DRIVE_MESSAGES.typedTextAppliedOverChanges);
    st().undo();
    expect(names()).toContain('Renamed');
  });
});

describe('a save to Google Drive, when another one arrives between the check and the upload', () => {
  const START = 'package Swarm {\n    part def Drone;\n}\n';
  let gateway: InMemoryDriveGateway;
  let clock = Date.UTC(2026, 11, 29, 12);
  const theirText = 'package Swarm {\n    part def Theirs;\n}\n';

  async function attached(opts: { headRevisionId?: boolean } = {}): Promise<string> {
    const auth = new FakeDriveAuth({ now: () => clock, loaded: true });
    gateway = new InMemoryDriveGateway({ now: () => clock, token: () => auth.token(), ...opts });
    setDriveServices({ auth, gateway, picker: null });
    const config = { clientId: '123456789012-abc123def456.apps.googleusercontent.com', privacyUrl: 'https://example.org/privacy/' };
    useAppStore.setState({ drive: { ...initialDriveState, configStatus: 'ready', config } });
    await st().driveSignIn();
    await openText(START, 'sysml');
    await st().driveSaveAs('Swarm');
    st().createElement('PartDefinition', idOf('Swarm'), 'Mine');
    return st().drive.file!.id;
  }
  /** Another person's save, after this page looked at the file and before its upload. */
  function between(write: () => void): void {
    const update = gateway.update.bind(gateway);
    vi.spyOn(gateway, 'update').mockImplementationOnce(async (...args) => {
      clock += 1000;
      write();
      clock += 1000;
      return update(...args);
    });
  }
  afterEach(() => setDriveServices(null));

  it('is said after the save, with the other’s name', async () => {
    const id = await attached();
    between(() => gateway.bump(id, theirText, 'Ada'));
    await st().driveSave();
    expect(gateway.textOf(id)).toContain('Mine');
    const { notice } = st().drive;
    expect(notice?.kind).toBe('info');
    expect(notice?.message).toMatch(/^Saved, but another save of Swarm\.sysml reached Drive just before yours \(Ada, /);
  });

  it('is not said of a save alone, nor of a file only renamed or shared meanwhile; and where Drive cannot tell, that is said', async () => {
    const id = await attached();
    await st().driveSave();
    expect(st().drive.notice).toBeNull();
    expect(gateway.calls.filter((c) => c.op === 'revisions'), 'no request more for a plain save').toEqual([]);

    st().createElement('PartDefinition', idOf('Swarm'), 'More');
    between(() => gateway.touchMeta(id));
    await st().driveSave();
    expect(st().drive.notice).toBeNull();

    st().createElement('PartDefinition', idOf('Swarm'), 'Again');
    between(() => gateway.bump(id, theirText, 'Ada'));
    vi.spyOn(gateway, 'revisions').mockRejectedValue(new Error('no list'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await st().driveSave();
    expect(st().drive.notice?.message).toBe(DRIVE_MESSAGES.saveOrderUnknown('Swarm.sysml'));
    warn.mockRestore();
  });
});

describe('what a run says beside what the model’s checks say', () => {
  it('Simulate and Solve leave the violated requirement in Problems', async () => {
    await openText('package P {\n    part def T {\n        attribute m : ScalarValues::Real = 5.0;\n        constraint c { m < 4.0 }\n    }\n    state def S {\n        entry; then a;\n        state a;\n    }\n}\n', 'sysml');
    st().runValidation();
    await vi.waitFor(() => expect(st().analysisRunning).toBeNull());
    const violated = () => st().diagnostics.filter((d) => d.code === 'validation/constraint-violation' || /violated/i.test(d.message)).length;
    expect(violated()).toBeGreaterThan(0);
    useAppStore.setState({ selectionId: idOf('S'), selectionIds: [idOf('S')] });
    st().simulate();
    expect(violated(), 'after Simulate').toBeGreaterThan(0);
    st().solveParametric();
    await vi.waitFor(() => expect(st().analysisRunning).toBeNull());
    expect(violated(), 'after Solve').toBeGreaterThan(0);
  });
});
