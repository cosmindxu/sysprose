/**
 * {@link connect} — wire a {@link Y.Doc} to the collaboration transport.
 *
 * BROWSER-SAFE. Uses:
 *   - {@link WebsocketProvider} from 'y-websocket' (native `WebSocket`, no `ws`)
 *   - {@link IndexeddbPersistence} from 'y-indexeddb' (offline cache; only when
 *     `indexedDB` exists — e.g. skipped under Node/SSR)
 *   - {@link Awareness} from 'y-protocols/awareness' (presence: user + selection)
 *
 * This module MUST NOT import "ws" or any y-websocket server code — that would
 * pull Node-only code into the browser bundle.
 */

import type * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import { IndexeddbPersistence } from 'y-indexeddb';
import { Awareness } from 'y-protocols/awareness';
import type { ElementId } from '../core/metamodel';

/** Identity of the local collaborator. */
export interface CollabUser {
  name: string;
  /** CSS colour for cursors/badges. Auto-derived from the client id if absent. */
  color?: string;
}

export interface ConnectOptions {
  /** WebSocket relay base URL, e.g. `ws://localhost:1234`. */
  url: string;
  /** Room / document name (collaborators sharing this string sync together). */
  room: string;
  /** The local user's presence identity. */
  user: CollabUser;
  /** The relay's shared secret (`COLLAB_TOKEN`), where it has one. */
  token?: string;
}

/** Live connection handle returned by {@link connect}. */
export interface CollabConnection {
  provider: WebsocketProvider;
  awareness: Awareness;
  persistence: IndexeddbPersistence | null;
  /** Tear down the transport (and awareness/persistence). */
  disconnect(): void;
}

/** A peer as surfaced to the UI. */
export interface Peer {
  clientId: number;
  name: string;
  color: string;
  selection: ElementId | null;
}

const PALETTE = [
  '#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4',
  '#42d4f4', '#f032e6', '#bfef45', '#fabed4', '#469990',
];

/** Deterministic colour for a client id (used when the user has none). */
export function colorForClient(clientId: number): string {
  return PALETTE[Math.abs(clientId) % PALETTE.length];
}

/**
 * The name the offline copy of a room is kept under in the browser: the relay's and the room's. By the room's alone, a room
 * `review` on one relay started from, and passed on, what `review` on another had held. On the relay of this computer
 * (`npm run collab`, port 1234, however its address is written) it is the room's name as before, so the copies people have are
 * found. A copy made on another relay before has that name too, and nothing in it says so.
 */
export function offlineName(url: string, room: string): string {
  let relay = url.trim();
  try {
    const u = new URL(relay);
    const path = u.pathname.replace(/\/+$/, '');
    if (u.protocol === 'ws:' && u.port === '1234' && path === '' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return room;
    relay = `${u.protocol}//${u.host}${path}`;
  } catch {
    // no address: it reaches no relay either
  }
  return `${relay} ${room}`;
}

export function connect(doc: Y.Doc, opts: ConnectOptions): CollabConnection {
  const awareness = new Awareness(doc);
  awareness.setLocalStateField('user', {
    name: opts.user.name,
    color: opts.user.color ?? colorForClient(doc.clientID),
  });
  awareness.setLocalStateField('selection', null);

  const provider = new WebsocketProvider(opts.url, opts.room, doc, {
    awareness,
    connect: true,
    ...(opts.token ? { params: { token: opts.token } } : {}),
  });

  let persistence: IndexeddbPersistence | null = null;
  const hasIdb =
    typeof globalThis !== 'undefined' &&
    typeof (globalThis as { indexedDB?: unknown }).indexedDB !== 'undefined';
  if (hasIdb) {
    persistence = new IndexeddbPersistence(offlineName(opts.url, opts.room), doc);
  }

  return {
    provider,
    awareness,
    persistence,
    disconnect() {
      try {
        provider.disconnect();
        provider.destroy();
      } catch {
        /* ignore */
      }
      if (persistence) {
        try {
          persistence.destroy();
        } catch {
          /* ignore */
        }
      }
      awareness.destroy();
    },
  };
}

/** Publish the local user's current selection to peers. */
export function setLocalSelection(awareness: Awareness, elementId: ElementId | null): void {
  awareness.setLocalStateField('selection', elementId);
}

/** Read the current set of REMOTE peers (excludes the local client). */
export function readPeers(awareness: Awareness): Peer[] {
  const peers: Peer[] = [];
  const localId = awareness.clientID;
  for (const [clientId, state] of awareness.getStates().entries()) {
    if (clientId === localId) continue;
    const user = (state?.user ?? {}) as { name?: string; color?: string };
    peers.push({
      clientId,
      name: user.name ?? `user-${clientId}`,
      color: user.color ?? colorForClient(clientId),
      selection: (state?.selection ?? null) as ElementId | null,
    });
  }
  return peers.sort((a, b) => a.clientId - b.clientId);
}
