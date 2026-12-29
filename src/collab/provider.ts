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
  /** Settles once this browser's own copy of the room, if it keeps one, is in the document — or after a while, where the browser does not give it. */
  offlineCopyRead?: Promise<void>;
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

  const waited = new Promise<void>((done) => setTimeout(done, 3_000));
  return {
    provider,
    awareness,
    persistence,
    offlineCopyRead: persistence === null ? Promise.resolve() : Promise.race([persistence.whenSynced.then(() => undefined), waited]),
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
    // Any program in the room writes this: what is not a name, a colour or an id is not passed on to the page.
    const user = (state?.user ?? {}) as { name?: unknown; color?: unknown };
    const selection: unknown = state?.selection;
    peers.push({
      clientId,
      name: typeof user.name === 'string' && user.name.trim() !== '' ? user.name.slice(0, 60) : `user-${clientId}`,
      color: typeof user.color === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(user.color) ? user.color : colorForClient(clientId),
      selection: typeof selection === 'string' ? selection : null,
    });
  }
  return peers.sort((a, b) => a.clientId - b.clientId);
}

/** How often a page looks, how often it asks the relay for a sign of life, and how long it waits for one before it says there is none. */
const RELAY_LOOK_MS = 1_000;
const RELAY_ASK_MS = 4_000;
const RELAY_SILENCE_MS = 10_000;

/**
 * Tell `onAnswers` when the relay stops answering, and when it does again. The transport itself closes a silent connection
 * after 30 seconds and calls it open until then. The page sends its presence every few seconds; a relay sends each presence
 * to all in the room, the sender too, so each of them is answered. A relay that has never answered one is not judged so.
 * The browser's own word that it is offline counts at once, but for a relay on this computer, which needs no network.
 */
export function watchRelay(conn: Pick<CollabConnection, 'provider' | 'awareness'>, onAnswers: (answers: boolean) => void): () => void {
  const { provider, awareness } = conn;
  const local = /^wss?:\/\/(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(`${provider.url ?? ''}/`);
  let answers = true;
  /** The relay answers presences: seen once. */
  let answered = false;
  /** When the presence that waits for an answer was sent; null when none does. */
  let waiting: number | null = null;
  let sent = 0;
  /** The first ones go out every second, so that a page cut off just after joining is told too. */
  let first = 5;
  let silent = 0;
  const say = (now: boolean): void => {
    if (now === answers) return;
    answers = now;
    onAnswers(now);
  };
  const look = (): void => {
    if (!local && typeof navigator !== 'undefined' && navigator.onLine === false) return say(false);
    if (provider.wsconnected !== true) {
      waiting = null; // the transport says so itself, and tries again
      return;
    }
    const now = Date.now();
    if (waiting !== null && provider.wsLastMessageReceived >= waiting) {
      answered = true;
      waiting = null;
    }
    if (waiting === null || !answered) {
      silent = 0;
      say(true);
    } else if (now - waiting > RELAY_SILENCE_MS) {
      // Not at the first look: after a long piece of work the page may not have read an answer that is here.
      silent += 1;
      if (silent > 1) say(false);
    }
    if (now - sent < RELAY_ASK_MS && (answered || first <= 0)) return;
    first -= 1;
    waiting ??= now;
    sent = now;
    awareness.setLocalState(awareness.getLocalState());
  };
  const timer = setInterval(look, RELAY_LOOK_MS);
  const net = typeof window === 'undefined' ? null : window;
  net?.addEventListener('offline', look);
  net?.addEventListener('online', look);
  return () => {
    clearInterval(timer);
    net?.removeEventListener('offline', look);
    net?.removeEventListener('online', look);
  };
}
