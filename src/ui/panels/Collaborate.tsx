/**
 * Collaborate — the real-time multi-user presence affordance.
 *
 * A single toolbar button (`tb-collab`) toggles an inline popover holding a room
 * input, Connect / Disconnect, a live connection-status indicator, and a
 * presence roster. The roster lists this client ("You") plus every remote peer,
 * each as a `collab-peer` row carrying `data-clientid` + name and a colour dot —
 * so the E2E can assert the participant count and each peer's colour.
 *
 * All state flows through {@link useAppStore}: `collab.connected/room/self/peers`
 * are read here; `connectCollab` / `disconnectCollab` drive the Yjs transport.
 * Nothing here imports the Node-only relay — the browser client is `../store`'s
 * `../collab` barrel (WebsocketProvider + awareness).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { relayOf, roomName, useAppStore } from '../store';
import { Popover, isInside } from './Popover';

export function Collaborate(): JSX.Element {
  const collab = useAppStore((s) => s.collab);
  const connectCollab = useAppStore((s) => s.connectCollab);
  const disconnectCollab = useAppStore((s) => s.disconnectCollab);
  const driveGuard = useAppStore((s) => s.driveGuard);

  const [open, setOpen] = useState(false);
  const [room, setRoom] = useState(collab.room || 'room-1');
  const [secret, setSecret] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // Keep the input in sync when the store's room changes (e.g. a link's room, joined).
  useEffect(() => {
    if (collab.room) setRoom(collab.room);
  }, [collab.room]);

  // Close the popover on an outside click.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!isInside(e.target, wrapRef, panelRef)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  // Joining lets the room's model change this one — or opens it in its place,
  // when the room has one already: with work no save holds — or unsaved changes to an
  // attached Google Drive file — the strip under the toolbar asks first.
  const onConnect = useCallback(() => {
    const target = room.trim() || 'room-1';
    driveGuard('Join room', 'dirty', () => (secret.trim() ? connectCollab(target, undefined, secret) : connectCollab(target)));
  }, [connectCollab, driveGuard, room, secret]);

  // In the room, or on the way in: what Disconnect leaves, also while the relay is out of reach.
  const inside = collab.phase !== undefined && collab.refused !== true;

  // Total participants = self + remote peers (drives the "N present" badge).
  const participants = collab.peers.length + 1;

  return (
    <div className="toolbar-collab" ref={wrapRef} style={{ position: 'relative' }}>
      <button
        data-testid="tb-collab"
        className={collab.connected ? 'is-active' : ''}
        onClick={() => setOpen((o) => !o)}
        title="Real-time collaboration"
      >
        <span
          className="collab-indicator"
          data-connected={collab.connected}
          style={{ background: collab.connected ? '#3cb44b' : 'var(--text-muted, #888)' }}
        />
        Collaborate
        {collab.connected ? ` (${participants})` : ''}
      </button>

      {open && (
        <Popover anchor={wrapRef} panelRef={panelRef} className="collab-panel" testid="collab-panel" align="end">
          <div className="collab-panel-title">Real-time collaboration</div>

          <label className="collab-field">
            <span>Room</span>
            <input
              data-testid="collab-room"
              className="collab-room-input"
              value={room}
              placeholder="room name"
              disabled={inside}
              onChange={(e) => setRoom(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !inside) onConnect();
              }}
            />
          </label>

          <label className="collab-field">
            <span>Secret</span>
            <input
              data-testid="collab-secret"
              className="collab-room-input"
              type="password"
              autoComplete="off"
              value={secret}
              placeholder="only if the relay has one"
              disabled={inside}
              onChange={(e) => setSecret(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !inside) onConnect();
              }}
            />
          </label>

          {/* A link can name another relay (`?collabUrl=`): whoever runs it gets the model. */}
          <div className="collab-status" data-testid="collab-relay">
            Relay: {relayOf(collab.url) ?? `${collab.url} (not a relay address)`}
          </div>

          <div className="collab-actions">
            <button
              data-testid="collab-connect"
              onClick={onConnect}
              disabled={inside}
              title="Join the room"
            >
              Connect
            </button>
            <button
              data-testid="collab-disconnect"
              onClick={() => disconnectCollab()}
              disabled={collab.phase === undefined}
              title="Leave the room"
            >
              Disconnect
            </button>
          </div>

          <div
            data-testid="collab-status"
            className={`collab-status ${collab.connected ? 'is-connected' : 'is-disconnected'}`}
            data-connected={collab.connected}
            data-room={collab.connected ? collab.room : ''}
          >
            {collab.connected
              ? `Connected to "${roomName(collab.room)}"`
              : collab.refused === true
                ? 'The relay refused: its secret is missing or wrong'
                : collab.phase === 'joining'
                  ? 'Waiting for the relay. Your model is not shared yet'
                  : collab.phase === 'in'
                    ? `No connection to "${roomName(collab.room)}"`
                    : 'Disconnected'}
          </div>

          <div className="collab-presence">
            <div className="collab-presence-title">Present ({participants})</div>

            {/* This client. */}
            <div
              className="collab-peer collab-peer-self"
              data-testid="collab-peer"
              data-clientid="self"
              data-self="true"
            >
              <span className="collab-dot" style={{ background: collab.self.color }} />
              <span className="collab-peer-name">{collab.self.name}</span>
              <span className="collab-peer-you">you</span>
            </div>

            {/* Remote peers. */}
            {collab.peers.map((p) => (
              <div
                key={p.clientId}
                className="collab-peer"
                data-testid="collab-peer"
                data-clientid={p.clientId}
              >
                <span className="collab-dot" style={{ background: p.color }} />
                <span className="collab-peer-name">{p.name}</span>
              </div>
            ))}
          </div>
        </Popover>
      )}
    </div>
  );
}

export default Collaborate;
