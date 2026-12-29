/**
 * The ends a connection inherits, after an edit: they follow the ones they are inherited from, on every route that edits
 * the model, so that the page reads what the file it saves reads.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { Model, type ElementRecord } from '@core/index';
import { bindModelToDoc } from '../../src/collab/model-doc';
import { connectorEndsOf } from '../../src/semantics/connectors';
import { icdReport } from '../../src/semantics/icd';

vi.mock('../../src/library/full-library', () => ({ loadFullStandardLibrary: () => {}, preloadFullLibrary: async () => {} }));
vi.mock('../../src/library/standard-library', () => ({ loadCuratedLibrary: () => {} }));
// No relay: a session here is its document, which the test syncs with a peer's.
const relay = vi.hoisted(() => ({ doc: null as import('yjs').Doc | null }));
vi.mock('../../src/collab/provider', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/collab/provider')>();
  const { Awareness } = await import('y-protocols/awareness');
  return {
    ...mod,
    connect: (doc: ConstructorParameters<typeof Awareness>[0]) => {
      relay.doc = doc;
      const awareness = new Awareness(doc);
      // The relay answers at once: the room is empty.
      const on = (event: string, listener: (is: boolean) => void) => { if (event === 'sync') listener(true); };
      return { provider: { on, off: () => {} }, awareness, persistence: null, disconnect: () => awareness.destroy() };
    },
  };
});

import { flushRecompute, initialDriveState, useAppStore, whenLibrarySettled } from '../../src/ui/store';
import { parseModel, serializeModel } from '@text/index';
import { SysmlApiServer } from '../../src/api/rest';

const SRC = `package P {
  item def Msg; port def PO { out item m : Msg; } port def PI { in item m : Msg; }
  part def A { port p1 : PO; } part def B { port p2 : PI; }
  part def Net { part a1 : A; part a2 : A; part b1 : B; connection l connect a1.p1 to b1.p2; }
  part def Small :> Net { part a9 : A; connection k :>> l; }
  part def Smaller :> Small { connection j :>> k; }
}`;
const st = () => useAppStore.getState();
const named = (m: Model, n: string, owner?: string): ElementRecord =>
  m.all().find((e) => e.declaredName === n && e.attrs.implicit !== true && (owner === undefined || m.get(e.ownerId ?? '')?.declaredName === owner))!;
/** The ends of the three connections, by name; and what icd says each joins. */
const ends = (m: Model): Record<string, string[]> => Object.fromEntries(['l', 'k', 'j'].filter((n) => named(m, n)).map((n) => [n, connectorEndsOf(m, named(m, n).id).map((id) => m.qualifiedName(id))]));
const joined = (m: Model): string[] => icdReport(m).rows.map((r) => `${r.connection}: ${r.ends.map((e) => e.part).join(' - ')}`);
const isFile = (m: Model, what: string): void => {
  const file = parseModel(serializeModel(m)).model;
  expect(ends(m), what).toEqual(ends(file));
  expect(joined(m), what).toEqual(joined(file));
  // Nothing the file does not hold is left behind, and nothing is written that nobody wrote.
  const members = (x: Model): string[] => x.all().filter((e) => e.eClass.endsWith('Usage') || e.eClass.endsWith('Definition')).map((e) => x.qualifiedName(e.id)).sort();
  expect(members(m), what).toEqual(members(file));
};
/** `connection l` drawn from a2 in place of a1. */
const moveEnd = (m: Model) => ({ source: [named(m, 'a2', 'Net').id] });

describe('the ends a connection inherits, when those it inherits are edited', () => {
  beforeEach(async () => {
    // The model the SDK edits: the first one.
    useAppStore.setState({ model: st().api.model, undoStack: [], redoStack: [], selectionId: null, selectionIds: [], drive: initialDriveState });
    st().importModel(SRC, 'sysml');
    await whenLibrarySettled();
    flushRecompute();
    expect(ends(st().model).k).toEqual(['P::Small::a1::p1', 'P::Small::b1::p2']);
  });
  const EDITS: [string, () => void, string[]][] = [
    ['a command moves the end', () => st().updateElement(named(st().model, 'l').id, moveEnd(st().model)), ['a2', 'b1::p2']],
    ['the SDK moves it', () => st().api.commit(() => st().api.update(named(st().model, 'l').id, moveEnd(st().model))), ['a2', 'b1::p2']],
    ['a raw call moves it', () => st().model.update(named(st().model, 'l').id, moveEnd(st().model)), ['a2', 'b1::p2']],
  ];
  for (const [what, edit, want] of EDITS) {
    it(`${what}: every connection down the line follows, back with Undo and forth with Redo`, () => {
      const before = [ends(st().model), joined(st().model)];
      edit();
      const after = [ends(st().model), joined(st().model)];
      expect(ends(st().model).l!.map((q) => q.split('::').slice(0, 3).pop())).toEqual(['a2', 'b1']);
      for (const n of ['k', 'j']) expect(ends(st().model)[n]!.map((q) => q.split('::').slice(2).join('::').replace(/^a2.*/, 'a2')), n).toEqual(want);
      isFile(st().model, what);
      if (!what.startsWith('a command')) return; // no undo step
      st().undo();
      expect([ends(st().model), joined(st().model)]).toEqual(before);
      st().redo();
      expect([ends(st().model), joined(st().model)]).toEqual(after);
      isFile(st().model, `${what}, redone`);
    });
  }

  it('the part it joins is renamed, removed, or redefined in the owner; the connection removed', () => {
    const steps: [string, () => void][] = [
      ['rename', () => st().updateElement(named(st().model, 'a1', 'Net').id, { declaredName: 'a7' })],
      ['a connection further up given ends of its own', () => st().updateElement(named(st().model, 'k').id, { source: [named(st().model, 'a9').id] })],
      ['remove l', () => st().deleteElement(named(st().model, 'l').id)],
      ['remove a1', () => st().deleteElement(named(st().model, 'a1', 'Net').id)],
      ['the specialization removed', () => st().deleteElement(st().model.relationshipsFrom(named(st().model, 'k').id).find((r) => r.eClass === 'Redefinition')!.id)],
    ];
    for (const [what, edit] of steps) {
      const before = ends(st().model);
      edit();
      isFile(st().model, what);
      st().undo();
      expect(ends(st().model), what).toEqual(before);
    }
  });

  /** What stays of a connection that inherits its ends, when one of the things it joins goes: itself, with what is written in it. */
  const DEEP = SRC.replace('connection k :>> l;', 'part :>> b1 { attribute w = 2; } connection k :>> l { attribute c = 5; }');
  const DELETIONS: [string, (m: Model) => ElementRecord][] = [
    ['the part it joins, redefined where it is', (m) => m.children(named(m, 'Small').id).find((e) => e.eClass === 'PartUsage' && e.declaredName !== 'a9' && e.attrs.implicit !== true)!],
    ['the part the other is written to join', (m) => named(m, 'b1', 'Net')],
    ['the port of its type', (m) => named(m, 'p2', 'B')],
    ['the type of the part', (m) => named(m, 'B')],
    ['the connection whose ends it has', (m) => named(m, 'l')],
    ['the definition around the other', (m) => named(m, 'Net')],
  ];
  const ROUTES: [string, boolean, (m: Model, id: string) => void][] = [
    ['a command', true, (_, id) => st().deleteElement(id)],
    ['the SDK', false, (_, id) => st().api.commit(() => { st().api.delete(id); })],
    ['a raw call', false, (m, id) => { m.remove(id); }],
  ];
  for (const [what, of] of DELETIONS) {
    it(`${what} is deleted: the connection stays, as in the text without it, back with Undo and forth with Redo`, () => {
      for (const [route, undoes, remove] of ROUTES) {
        st().importModel(DEEP, 'sysml');
        const m = st().model;
        const [k, j] = [named(m, 'k').id, named(m, 'j').id];
        const before = serializeModel(m);
        remove(m, of(m).id);
        const now = st().model;
        expect([now.has(k), now.has(j)], route).toEqual([true, true]);
        expect(serializeModel(now), route).toMatch(/connection k\b[^;{]*\{\s*attribute c = 5;/);
        expect(serializeModel(now), route).not.toMatch(/connection [kj]\b[^;{]* connect /);
        for (const e of now.all()) for (const x of [...(e.source ?? []), ...(e.target ?? [])]) expect(now.has(x), route).toBe(true);
        // A copy of the port of a type stays in the model after it: what the other connection joins then is not looked at here.
        const same = (name: string): void => { if (!what.includes('type')) isFile(st().model, name); };
        same(`${what}, ${route}`);
        if (!undoes) continue;
        const after = serializeModel(now);
        st().undo();
        expect(serializeModel(st().model)).toBe(before);
        isFile(st().model, `${what}, undone`);
        st().redo();
        expect(serializeModel(st().model)).toBe(after);
        same(`${what}, redone`);
      }
    });
  }

  it('what a deleted connection holds goes with it, on every route and back with Undo', () => {
    const src = SRC.replace('connect a1.p1 to b1.p2;', 'connect a1.p1 to b1.p2 { attribute cap = 20; part shield { attribute w = 1; } connection inner connect a1 to shield; }');
    for (const [route, undoes, remove] of ROUTES) {
      st().importModel(src, 'sysml');
      const before = serializeModel(st().model);
      remove(st().model, named(st().model, 'b1', 'Net').id);
      const now = serializeModel(st().model);
      expect(now, route).not.toMatch(/cap|shield|inner|\bw\b/);
      expect(st().model.roots().filter((e) => e.attrs.isLibrary !== true).map((e) => e.declaredName), route).toEqual(['P']);
      expect([named(st().model, 'k'), named(st().model, 'j')].every((e) => e !== undefined), route).toBe(true);
      if (!undoes) continue;
      st().undo();
      expect(serializeModel(st().model)).toBe(before);
      st().redo();
      expect(serializeModel(st().model)).toBe(now);
    }
  });

  it('a connection that inherits its ends deleted: no copy of a part or port made for them is left', () => {
    for (const src of [SRC, DEEP, SRC.replace('connection k :>> l;', 'part :>> b1; connection k :>> l;'), SRC.replace('connection k :>> l;', 'part :>> b1; connection own connect a9.p1 to b1.p2;')]) {
      for (const [route, undoes, remove] of ROUTES) {
        for (const names of [['j', 'k'], ['k', 'j'], ['own']]) {
          st().importModel(src, 'sysml');
          const before = [serializeModel(st().model), ends(st().model)];
          const there = names.filter((n) => named(st().model, n) !== undefined);
          for (const n of there) remove(st().model, named(st().model, n).id);
          const file = parseModel(serializeModel(st().model)).model;
          const all = (m: Model): string[] => m.all().filter((e) => e.attrs.isLibrary !== true && e.eClass.endsWith('Usage')).map((e) => `${m.qualifiedName(e.id)}${e.attrs.implicit === true ? ' implicit' : ''}`).sort();
          expect(all(st().model), `${route} ${names.join()}`).toEqual(all(file));
          if (!undoes) continue;
          for (const _ of there) st().undo();
          expect([serializeModel(st().model), ends(st().model)]).toEqual(before);
        }
      }
    }
  });

  it('with nothing that reads the ends again, none is left that names what was removed', () => {
    const m = parseModel(DEEP).model;
    const k = named(m, 'k').id;
    m.remove(DELETIONS[0]![1](m).id);
    expect(m.has(k)).toBe(true);
    for (const id of [...(m.get(k)!.source ?? []), ...(m.get(k)!.target ?? [])]) expect(m.has(id)).toBe(true);
    isFile(parseModel(serializeModel(m)).model, 'saved as it is');
    expect(serializeModel(m)).toMatch(/connection k :>> l \{/);
  });

  it('one further up given ends of its own gives them on, in whichever order the two are written', () => {
    st().importModel(SRC.replace(/ {2}part def Small :> Net .*\n/, '').replace(/\n\}$/, '\n  part def Small :> Net { part a9 : A; connection k :>> l; }\n}'), 'sysml');
    st().updateElement(named(st().model, 'k').id, { source: [named(st().model, 'a9').id] });
    expect(ends(st().model).j![0]).toContain('a9');
    isFile(st().model, 'k moved, j written before it');
  });

  it('an end a person moved stays where it was put, whatever the other does after', () => {
    st().updateElement(named(st().model, 'k').id, { target: [named(st().model, 'a9').id] });
    const own = ends(st().model).k;
    st().updateElement(named(st().model, 'l').id, moveEnd(st().model));
    expect(ends(st().model).k).toEqual(own);
  });

  it('in a room: a peer who moves it moves them all, and the page has them once', async () => {
    const peerDoc = new Y.Doc();
    st().connectCollab('ends-room');
    try {
      const roomDoc = relay.doc!;
      Y.applyUpdate(peerDoc, Y.encodeStateAsUpdate(roomDoc));
      roomDoc.on('update', (u: Uint8Array, origin: unknown) => { if (origin !== 'peer') Y.applyUpdate(peerDoc, u, 'room'); });
      peerDoc.on('update', (u: Uint8Array, origin: unknown) => { if (origin !== 'room') Y.applyUpdate(roomDoc, u, 'peer'); });
      const peer = new Model();
      bindModelToDoc(peer, peerDoc);
      // The page edits: the peer has what the page has.
      st().updateElement(named(st().model, 'l').id, moveEnd(st().model));
      expect(ends(peer)).toEqual(ends(st().model));
      isFile(peer, 'the page moved it');
      st().undo();
      expect(ends(peer)).toEqual(ends(st().model));
      isFile(peer, 'the page undid it');
      // A peer edits, and its app settles its own edit.
      const { settleRedefinitionsAfter } = await import('@text/index');
      const events: Parameters<typeof settleRedefinitionsAfter>[1][number][] = [];
      const stop = peer.subscribe((batch) => events.push(...batch));
      peer.update(named(peer, 'l').id, moveEnd(peer));
      stop();
      settleRedefinitionsAfter(peer, events);
      expect(ends(st().model)).toEqual(ends(peer));
      isFile(st().model, 'a peer moved it');
      // What it joins is removed, by the page and by a peer: the connection stays on both.
      const left = () => ['k', 'j'].map((n) => [named(st().model, n) !== undefined, named(peer, n) !== undefined]);
      st().deleteElement(named(st().model, 'b1', 'Net').id);
      expect(left()).toEqual([[true, true], [true, true]]);
      isFile(peer, 'the page removed what it joins');
      st().undo();
      expect(ends(peer)).toEqual(ends(st().model));
      const more: typeof events = [];
      const stopMore = peer.subscribe((batch) => more.push(...batch));
      peer.remove(named(peer, 'b1', 'Net').id);
      stopMore();
      settleRedefinitionsAfter(peer, more);
      expect(left()).toEqual([[true, true], [true, true]]);
      isFile(st().model, 'a peer removed what it joins');
    } finally {
      st().disconnectCollab();
      peerDoc.destroy();
    }
  });

  it('a commit over REST', () => {
    const page = parseModel(SRC).model;
    const srv = new SysmlApiServer(page);
    const res = srv.apiFetch('POST', '/projects/project-default/commits', { changes: [{ operation: 'update', identifier: named(page, 'l').id, element: { source: [{ '@id': named(page, 'a2', 'Net').id }] } }] });
    expect(res.status).toBe(201);
    const after = (srv as unknown as { repo: { getModelAtCommit(id: string): Model } }).repo.getModelAtCommit((res.body as { '@id': string })['@id']);
    expect(ends(after).k![0]).toContain('a2');
    isFile(after, 'commit');
    const gone = srv.apiFetch('POST', '/projects/project-default/commits', { changes: [{ operation: 'delete', identifier: named(page, 'b1', 'Net').id }] });
    expect(gone.status).toBe(201);
    const without = (srv as unknown as { repo: { getModelAtCommit(id: string): Model } }).repo.getModelAtCommit((gone.body as { '@id': string })['@id']);
    expect([named(without, 'k'), named(without, 'j')].every((e) => e !== undefined)).toBe(true);
    isFile(without, 'commit of a removal');
  });
});
