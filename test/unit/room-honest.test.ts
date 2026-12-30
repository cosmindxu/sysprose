/**
 * A collaboration room neither mixes two people's values into a third, nor lets one malformed entry stop a page, nor puts
 * the model of each page that joins beside the room's; and a page that is cut off says so (review of 2026-12-28).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness';

vi.mock('../../src/library/full-library', () => ({ loadFullStandardLibrary: () => {}, preloadFullLibrary: async () => {} }));
vi.mock('../../src/library/standard-library', () => ({ loadCuratedLibrary: () => {} }));

/** The relay, played by the test: what the room holds, when it answers, what it says of the connection. */
const relay = vi.hoisted(() => ({
  room: null as import('yjs').Doc | null,
  doc: null as import('yjs').Doc | null,
  on: {} as Record<string, (arg: never) => void>,
  /** This browser's own copy of the room: what puts it into the page's document, and says that it is there. */
  copy: null as ((doc: import('yjs').Doc) => Promise<void>) | null,
}));
vi.mock('../../src/collab/provider', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/collab/provider')>();
  const aware = await import('y-protocols/awareness');
  return {
    ...mod,
    connect: (doc: import('yjs').Doc) => {
      relay.doc = doc;
      relay.on = {};
      const awareness = new aware.Awareness(doc);
      const on = (event: string, listener: (arg: never) => void): void => void (relay.on[event] = listener);
      return { provider: { on, off: () => {} }, awareness, persistence: relay.copy && {}, offlineCopyRead: relay.copy?.(doc), disconnect: () => awareness.destroy() };
    },
  };
});

import { Model } from '@core/index';
import { bindModelToDoc } from '../../src/collab';
import { readPeers, watchRelay } from '../../src/collab/provider';
import { createDefaultStore } from '@persistence/index';
import { commandById } from '../../src/ui/commands';
import { applyTypedText, flushRecompute, initialDriveState, openText, useAppStore, whenLibrarySettled } from '../../src/ui/store';
import { RoomStrip } from '../../src/ui/panels/RoomStrip';
import { createElement } from 'react';
import { render } from '@testing-library/react';

/** Two documents that exchange what they hold when told to. */
function pair(): { a: Y.Doc; b: Y.Doc; sync: () => void } {
  const a = new Y.Doc();
  const b = new Y.Doc();
  const sync = (): void => {
    const [ua, ub] = [Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)), Y.encodeStateAsUpdate(b, Y.encodeStateVector(a))];
    Y.applyUpdate(b, ua, 'remote');
    Y.applyUpdate(a, ub, 'remote');
  };
  return { a, b, sync };
}

describe('two people change one value at once', () => {
  const VALUES: Array<Record<string, unknown>> = [
    { value: 500, unit: 'g' },
    { value: 6, unit: 'kg' },
    { value: 7, unit: undefined },
    { value: 'x + 1', unit: undefined, valueText: undefined },
    { value: 0.1, valueText: '1.0e-1', unit: 'kg' },
    { value: undefined, unit: undefined, valueText: undefined },
    { value: undefined, unit: 'g', valueText: undefined, defaultValue: 3 },
  ];
  const held = (m: Model): string => {
    const { value, unit, valueText, defaultValue } = m.get('m')!.attrs;
    return JSON.stringify({ value, unit, valueText, defaultValue });
  };

  it('the room keeps the value of one of them, whole, on every page', () => {
    for (const [i, first] of VALUES.entries()) {
      for (const [j, second] of VALUES.entries()) {
        for (const ids of [[1, 2], [2, 1]] as const) {
          for (const start of [{ value: 1, unit: 'g' }, { value: 1, valueText: '1.0' }, {}] as const) {
            const { a, b, sync } = pair();
            [a.clientID, b.clientID] = ids;
            const m1 = new Model();
            m1.create('AttributeUsage', { id: 'm', declaredName: 'm', attrs: { ...start } as never });
            bindModelToDoc(m1, a);
            sync();
            const m2 = new Model();
            bindModelToDoc(m2, b);
            m1.setAttrs('m', first as never);
            const one = held(m1);
            m2.setAttrs('m', second as never);
            const two = held(m2);
            sync();
            const said = `${i} against ${j} from ${JSON.stringify(start)}, ids ${ids}`;
            expect(held(m2), said).toBe(held(m1));
            expect([one, two], said).toContain(held(m1));
            // And the next change of either goes in as it is.
            m2.setAttrs('m', { value: 9, unit: 'mg', valueText: undefined, defaultValue: undefined });
            sync();
            expect(held(m1), said).toBe(held(m2));
            expect(m1.get('m')!.attrs).toMatchObject({ value: 9, unit: 'mg' });
          }
        }
      }
    }
  });
});

/** Entries of a room's document no page of this app writes. */
const MALFORMED: Array<[string, (elements: Y.Map<unknown>) => void]> = [
  ['a text in place of an element', (e) => e.set('bad', 'boom')],
  ['a plain object', (e) => e.set('bad', { eClass: 'PartUsage' })],
  ['nothing', (e) => e.set('bad', null)],
  ['an element with no kind', (e) => e.set('bad', new Y.Map([['declaredName', 'x']]))],
  ['a name that is an object', (e) => e.set('bad', new Y.Map<unknown>([['eClass', 'PartUsage'], ['declaredName', { marker: 1 }]]))],
  ['an owner that is a number', (e) => e.set('bad', new Y.Map<unknown>([['eClass', 'PartUsage'], ['ownerId', 7]]))],
  ['ends that are no ids', (e) => e.set('bad', new Y.Map<unknown>([['eClass', 'FeatureTyping'], ['source', [1]], ['target', 'p']]))],
  ['attributes in a list', (e) => e.set('bad', new Y.Map<unknown>([['eClass', 'PartUsage'], ['attrs', new Y.Array()]]))],
  ['an attribute that is a document of its own', (e) => e.set('bad', new Y.Map<unknown>([['eClass', 'PartUsage'], ['attrs', new Y.Map([['value', new Y.Map()]])]]))],
];

describe('an entry of the room that is no element', () => {
  it.each(MALFORMED)('%s: left out, the page told, and its own edits still go out and others’ come in', (_what, write) => {
    const { a, b, sync } = pair();
    const m1 = new Model();
    m1.create('Package', { id: 'P', declaredName: 'P' });
    const told: string[][] = [];
    bindModelToDoc(m1, a, { onUnread: (ids) => told.push(ids) });
    sync();
    const m2 = new Model();
    bindModelToDoc(m2, b);

    b.transact(() => write(b.getMap('elements')), 'another program');
    sync();
    expect(m1.has('bad')).toBe(false);
    expect(told.at(-1)).toEqual(['bad']);
    m1.create('PartUsage', { id: 'mine', declaredName: 'mine', ownerId: 'P' });
    sync();
    expect(m2.get('mine')?.declaredName, 'the page’s edit goes out').toBe('mine');
    m2.create('PartUsage', { id: 'theirs', declaredName: 'theirs', ownerId: 'P' });
    sync();
    expect(m1.get('theirs')?.declaredName, 'a peer’s comes in').toBe('theirs');

    // A page that joins now, and one that replaces the model whole (Undo, Apply).
    const c = new Y.Doc();
    Y.applyUpdate(c, Y.encodeStateAsUpdate(a), 'remote');
    const m3 = new Model();
    bindModelToDoc(m3, c);
    expect(m3.all().map((e) => e.id).sort()).toEqual(['P', 'mine', 'theirs']);
    m1.reset(m1.toJSON());
    sync();
    expect(m2.all().map((e) => e.id).sort()).toEqual(['P', 'mine', 'theirs']);
  });

  it('what is under it stands at the top level, and is under it once it is one', () => {
    const { a, b, sync } = pair();
    const m1 = new Model();
    bindModelToDoc(m1, a);
    b.transact(() => {
      const e = b.getMap<unknown>('elements');
      e.set('bad', new Y.Map<unknown>([['eClass', 5]]));
      e.set('kid', new Y.Map<unknown>([['eClass', 'PartUsage'], ['declaredName', 'kid'], ['ownerId', 'bad']]));
    });
    sync();
    expect(m1.get('kid')?.ownerId).toBeNull();
    b.transact(() => (b.getMap('elements').get('bad') as Y.Map<unknown>).set('eClass', 'Package'));
    sync();
    expect(m1.get('kid')?.ownerId).toBe('bad');
  });

  it('a peer is shown with a name, a colour and a selection, whatever it sent', () => {
    const mine = new Awareness(new Y.Doc());
    const wrong: Array<Record<string, unknown>> = [
      { user: { name: { marker: 1 }, color: 5 }, selection: { a: 1 } },
      { user: 'me', selection: 3 },
      { user: { name: 'x'.repeat(500), color: 'url(http://elsewhere.example/a.png)' } },
      { user: null },
    ];
    for (const state of wrong) {
      const theirs = new Awareness(new Y.Doc());
      theirs.setLocalState(state);
      applyAwarenessUpdate(mine, encodeAwarenessUpdate(theirs, [theirs.clientID]), 'test');
    }
    const peers = readPeers(mine);
    expect(peers).toHaveLength(wrong.length);
    for (const p of peers) {
      expect(typeof p.name).toBe('string');
      expect(p.name.length).toBeLessThanOrEqual(60);
      expect(p.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(p.selection === null || typeof p.selection === 'string').toBe(true);
    }
  });
});

const st = () => useAppStore.getState();
const names = () => st().model.all().filter((e) => e.attrs.isLibrary !== true).map((e) => e.declaredName).filter(Boolean);
/** The relay answers: the room's document is in the page's, and each has the other's edits from now on. */
function answer(room: Y.Doc): void {
  const doc = relay.doc!;
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(room), 'relay');
  doc.on('update', (u: Uint8Array, origin: unknown) => { if (origin !== 'relay') Y.applyUpdate(room, u, 'page'); });
  room.on('update', (u: Uint8Array, origin: unknown) => { if (origin !== 'page') Y.applyUpdate(doc, u, 'relay'); });
  relay.on.status?.({ status: 'connected' } as never);
  relay.on.sync?.(true as never);
}
function roomWith(name: string): { room: Y.Doc; peer: Model } {
  const room = new Y.Doc();
  const peer = new Model();
  const root = peer.create('Package', { declaredName: name });
  peer.create('PartDefinition', { declaredName: `${name}Part`, ownerId: root.id });
  bindModelToDoc(peer, room);
  return { room, peer };
}

describe('a page that joins a room', () => {
  beforeEach(async () => {
    await whenLibrarySettled();
    useAppStore.setState({ drive: { ...initialDriveState, configStatus: 'absent' } });
    await openText('package Mine {\n    part def MinePart;\n}\n', 'sysml');
    flushRecompute();
  });
  afterEach(() => st().disconnectCollab());

  it('opens the model the room holds in place of its own, and puts nothing of its own into the room', () => {
    const { room, peer } = roomWith('Room');
    st().connectCollab('r');
    expect(st().collab.connected).toBe(false);
    expect(names(), 'nothing is shared or replaced before the relay answers').toEqual(['Mine', 'MinePart']);
    expect(relay.doc!.getMap('elements').size).toBe(0);
    answer(room);
    expect(st().collab.connected).toBe(true);
    expect(names()).toEqual(['Room', 'RoomPart']);
    expect(peer.all().map((e) => e.declaredName)).toEqual(['Room', 'RoomPart']);
    expect(st().projectName).toBe('Room');
    expect(st().textBuffer).toContain('package Room');
    expect(st().drive.notice?.message).toContain('was not put into the room');
    // An Undo must not put the model from before joining over everyone's.
    st().undo();
    expect(peer.all().map((e) => e.declaredName)).toEqual(['Room', 'RoomPart']);
    st().createElement('PartDefinition', peer.roots()[0]!.id, 'New');
    expect(peer.all().map((e) => e.declaredName)).toContain('New');
  });

  it('gives an empty room its model', () => {
    const room = new Y.Doc();
    st().connectCollab('r');
    answer(room);
    const late = new Model();
    bindModelToDoc(late, room);
    expect(late.all().map((e) => e.declaredName).filter(Boolean)).toEqual(['Mine', 'MinePart']);
    expect(names()).toEqual(['Mine', 'MinePart']);
    expect(st().drive.notice).toBeNull();
  });

  it('says so when an Undo takes back what another page changed since', () => {
    const { room, peer } = roomWith('Room');
    st().connectCollab('r');
    answer(room);
    const root = peer.roots()[0]!.id;
    st().createElement('PartDefinition', root, 'Ours');
    st().undo();
    expect(st().drive.notice?.message ?? '', 'nobody else changed anything').not.toContain('the others');
    st().redo();
    peer.create('PartDefinition', { declaredName: 'Theirs', ownerId: root });
    expect(names()).toContain('Theirs');
    st().undo();
    expect(names()).not.toContain('Theirs');
    expect(st().drive.notice?.message).toContain('what the others changed since is taken back too');
    st().redo();
    expect(peer.all().map((e) => e.declaredName)).toEqual(expect.arrayContaining(['Ours', 'Theirs']));
  });

  it('asks about work begun while the relay had not answered', () => {
    const { room } = roomWith('Room');
    st().connectCollab('r');
    st().createElement('PartDefinition', null, 'Meanwhile');
    flushRecompute();
    answer(room);
    expect(names()).toContain('Meanwhile');
    expect(st().drive.prompt).toMatchObject({ kind: 'guard', label: 'Join room' });
  });

  it('with a malformed entry in the room: joins, and says how much it cannot read', () => {
    const { room } = roomWith('Room');
    room.getMap('elements').set('bad', 'boom');
    st().connectCollab('r');
    answer(room);
    expect(names()).toEqual(['Room', 'RoomPart']);
    const strip = render(createElement(RoomStrip));
    expect(strip.getByTestId('room-unread').textContent).toContain('1 element of this room cannot be read');
    strip.unmount();
  });

  it('cut off from the relay, says so beside the model, and not once it is back', () => {
    const { room } = roomWith('Room');
    st().connectCollab('r');
    const strip = render(createElement(RoomStrip));
    const shown = () => {
      strip.rerender(createElement(RoomStrip));
      return strip.queryByTestId('room-cut-off')?.textContent ?? null;
    };
    expect(shown()).toBeNull();
    answer(room);
    expect(shown()).toBeNull();
    relay.on.status!({ status: 'disconnected' } as never);
    expect(shown()).toContain('No connection to the room r');
    relay.on.status!({ status: 'connected' } as never);
    expect(shown()).toBeNull();
    strip.unmount();
  });
});

describe('a page that joins a room again, with the project that was in it', () => {
  const store = createDefaultStore();
  const stored = async () => (await store.loadProject('Mine'))?.elements.map((e) => e.declaredName).filter(Boolean);
  const save = async () => {
    await commandById('tb-save')!.run();
    flushRecompute();
  };
  const add = (name: string) => {
    st().createElement('PartDefinition', st().model.all().find((e) => e.declaredName === 'Mine')!.id, name);
    flushRecompute();
  };
  const said = () => st().drive.notice?.message ?? '';
  const join = (room: Y.Doc) => {
    st().connectCollab('r');
    answer(room);
  };
  /** What a person does: Join asks where work is unsaved. */
  const joinAsked = (room: Y.Doc) => st().driveGuard('Join room', 'dirty', () => join(room));
  let room: Y.Doc;

  beforeEach(async () => {
    await whenLibrarySettled();
    localStorage.clear();
    relay.copy = null;
    useAppStore.setState({ drive: { ...initialDriveState, configStatus: 'absent' } });
    await openText('package Mine {\n    part def MinePart;\n}\n', 'sysml');
    flushRecompute();
    // The project goes into an empty room, gets a part there, and leaves it.
    room = new Y.Doc();
    join(room);
    add('InRoom');
    st().disconnectCollab();
    await save();
  });
  afterEach(() => {
    st().disconnectCollab();
    relay.copy = null;
  });

  /** The room's model is on screen, the page says that yours is another, and no Save replaces the stored one unasked. */
  async function told(kept: string[]): Promise<void> {
    expect(names()).toEqual(['Mine', 'MinePart', 'InRoom']);
    expect(said()).toContain('What only yours has is not in the room');
    expect(said()).toContain('still in this browser');
    await save();
    expect(await stored(), 'the saved version is not replaced').toEqual(kept);
    expect(st().drive.prompt).toMatchObject({ kind: 'save-over', name: 'Mine', why: 'room' });
    st().disconnectCollab();
    await st().answerSaveOver('cancel');
    // Not after leaving the room either; and the way back.
    await save();
    expect(await stored()).toEqual(kept);
    await st().answerSaveOver('rename', 'Mine of the room');
    await st().loadProject('Mine');
    expect(names()).toEqual(kept);
  }

  it('changes saved since are not replaced without a word, and Save asks before it stores the room’s model over them', async () => {
    add('Alone');
    await save();
    joinAsked(room);
    expect(st().drive.prompt, 'all is saved').toBeNull();
    await told(['Mine', 'MinePart', 'InRoom', 'Alone']);
  });

  it('so after a reload, the project opened from this browser; and in a second tab', async () => {
    add('Alone');
    await save();
    st().newProject();
    flushRecompute();
    await st().loadProject('Mine');
    await whenLibrarySettled();
    flushRecompute();
    joinAsked(room);
    await told(['Mine', 'MinePart', 'InRoom', 'Alone']);
  });

  it('so with a change to an element of the room', async () => {
    st().updateElement(st().model.all().find((e) => e.declaredName === 'InRoom')!.id, { declaredName: 'Renamed' });
    flushRecompute();
    await save();
    joinAsked(room);
    expect(names()).toEqual(['Mine', 'MinePart', 'InRoom']);
    expect(said()).toContain('What only yours has is not in the room');
    await save();
    expect(await stored()).toEqual(['Mine', 'MinePart', 'Renamed']);
    await st().answerSaveOver('replace');
    expect(await stored()).toEqual(['Mine', 'MinePart', 'InRoom']);
    await save();
    expect(st().drive.prompt, 'asked once').toBeNull();
  });

  it('an element deleted outside the room is back, and that is said; Save loses nothing, and does not ask', async () => {
    st().deleteElement(st().model.all().find((e) => e.declaredName === 'InRoom')!.id);
    flushRecompute();
    await save();
    joinAsked(room);
    expect(names()).toEqual(['Mine', 'MinePart', 'InRoom']);
    expect(said()).toContain('has an element your Mine did not have');
    await save();
    expect(st().drive.prompt).toBeNull();
    expect(await stored()).toEqual(['Mine', 'MinePart', 'InRoom']);
  });

  it('so with text typed: asked first, saved with it, and then as any other', async () => {
    st().setTextBuffer(st().textBuffer.replace('part def InRoom;', 'part def InRoom;\n    part def Typed;'));
    joinAsked(room);
    expect(st().drive.prompt).toMatchObject({ kind: 'guard', label: 'Join room' });
    expect(names(), 'nothing is replaced before the answer').toEqual(['Mine', 'MinePart', 'InRoom']);
    await st().driveRunPending('save');
    expect(await stored()).toEqual(['Mine', 'MinePart', 'InRoom', 'Typed']);
    expect(names()).toEqual(['Mine', 'MinePart', 'InRoom']);
    expect(said()).toContain('still in this browser');
    await save();
    expect(await stored(), 'not replaced').toEqual(['Mine', 'MinePart', 'InRoom', 'Typed']);
    expect(st().drive.prompt).toMatchObject({ kind: 'save-over', name: 'Mine' });
  });

  it('so with typed text applied, which makes every element anew', async () => {
    st().setTextBuffer(st().textBuffer.replace('part def InRoom;', 'part def InRoom;\n    part def Typed;'));
    applyTypedText();
    flushRecompute();
    await save();
    joinAsked(room);
    expect(said()).toContain('still in this browser');
    await save();
    expect(await stored()).toEqual(['Mine', 'MinePart', 'InRoom', 'Typed']);
    expect(st().drive.prompt).toMatchObject({ kind: 'save-over', name: 'Mine' });
  });

  it('nothing is said of the same model, and Save does not ask where the room holds all of it and what others added', async () => {
    joinAsked(room);
    expect(said()).toBe('');
    st().disconnectCollab();
    const peer = new Model();
    bindModelToDoc(peer, room);
    peer.create('PartDefinition', { declaredName: 'Theirs', ownerId: peer.roots()[0]!.id });
    joinAsked(room);
    expect(names()).toContain('Theirs');
    expect(said()).toContain('has an element your Mine did not have, and all of yours');
    await save();
    expect(st().drive.prompt).toBeNull();
    expect(await stored()).toContain('Theirs');
  });

  it('changes made while cut off are in this browser’s copy of the room: they come in, and nothing is said', async () => {
    // The copy holds what the relay never got.
    const copy = new Y.Doc();
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(room));
    const cut = new Model();
    bindModelToDoc(cut, copy);
    cut.create('PartDefinition', { declaredName: 'CutOff', ownerId: cut.roots()[0]!.id });
    st().model.create('PartDefinition', cut.all().find((e) => e.declaredName === 'CutOff')!);
    flushRecompute();
    await save();

    let read!: () => void;
    const gate = new Promise<void>((done) => (read = done));
    relay.copy = (doc) => gate.then(() => Y.applyUpdate(doc, Y.encodeStateAsUpdate(copy), 'copy'));
    joinAsked(room);
    expect(st().collab.phase, 'not before the copy is read').toBe('joining');
    read();
    await vi.waitFor(() => expect(st().collab.phase).toBe('in'));
    expect(names()).toEqual(['Mine', 'MinePart', 'InRoom', 'CutOff']);
    expect(said()).toBe('');
    const late = new Model();
    bindModelToDoc(late, room);
    expect(late.all().map((e) => e.declaredName), 'and go to the others').toContain('CutOff');
  });

  it('with the relay out of reach the copy opens after a while; with it, the relay is waited for', async () => {
    add('Alone');
    await save();
    const copy = Y.encodeStateAsUpdate(room);
    relay.copy = async (doc) => void Y.applyUpdate(doc, copy, 'copy');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      st().connectCollab('r');
      await vi.advanceTimersByTimeAsync(1_000);
      expect(st().collab.phase).toBe('joining');
      expect(names()).toContain('Alone');
      await vi.advanceTimersByTimeAsync(3_000);
      expect(st().collab.phase).toBe('in');
    } finally {
      vi.useRealTimers();
    }
    await told(['Mine', 'MinePart', 'InRoom', 'Alone']);
  });
});

describe('the watch over the relay', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** The transport, which asks every 4 seconds (`resyncInterval`), and a relay that answers while `up` says so. */
  function watched(url: string, up: () => boolean) {
    const provider = { url, wsconnected: true, wsLastMessageReceived: Date.now() };
    const asks = setInterval(() => up() && setTimeout(() => (provider.wsLastMessageReceived = Date.now()), 50), 4_000);
    const said: boolean[] = [];
    const stop = watchRelay({ provider } as never, (now) => said.push(now));
    return { said, provider, stop: () => (stop(), clearInterval(asks)) };
  }

  it('says within 15 seconds that the relay stopped answering, also just after joining, and when it answers again', () => {
    for (const before of [0, 60_000]) {
      let up = true;
      const { said, stop } = watched('ws://relay.example:1234/r', () => up);
      vi.advanceTimersByTime(before);
      expect(said).toEqual([]);
      up = false;
      vi.advanceTimersByTime(15_000);
      expect(said).toEqual([false]);
      up = true;
      vi.advanceTimersByTime(6_000);
      expect(said).toEqual([false, true]);
      stop();
    }
  });

  it('leaves a closed connection to the transport, which says so itself', () => {
    const { said, stop, provider } = watched('ws://relay.example:1234/r', () => false);
    provider.wsconnected = false;
    vi.advanceTimersByTime(60_000);
    expect(said).toEqual([]);
    stop();
  });

  it('takes the browser’s word that it is offline, but not for this computer’s relay', () => {
    const online = vi.spyOn(navigator, 'onLine', 'get');
    const far = watched('ws://relay.example:1234/r', () => true);
    const near = watched('ws://localhost:1234/r', () => true);
    vi.advanceTimersByTime(60_000);
    online.mockReturnValue(false);
    window.dispatchEvent(new Event('offline'));
    expect(far.said).toEqual([false]);
    expect(near.said).toEqual([]);
    online.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    expect(far.said).toEqual([false, true]);
    for (const w of [far, near]) w.stop();
    online.mockRestore();
  });
});
