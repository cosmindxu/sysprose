/**
 * CollabInvite — asks before a link joins a collaboration room.
 *
 * `?room=…&collabUrl=…` names a room and the relay it is on. Whoever is in the room gets the model this page works on, and may
 * change it, so the link only asks (and one that names only a relay asks when the user joins a room of their own there): this strip says which room, on whose relay, and what is shared, and joins on **Join and
 * share**. Neither button has the focus, so no key pressed for something else answers it.
 */
import { useAppStore, relayOf, roomName } from '../store';

export function CollabInvite(): JSX.Element | null {
  const invite = useAppStore((s) => s.collab.invite ?? null);
  const connectCollab = useAppStore((s) => s.connectCollab);
  const driveGuard = useAppStore((s) => s.driveGuard);
  if (invite === null) return null;
  const { room, url, secret } = invite;
  return (
    <div className="drive-strip" data-testid="collab-invite" role="alert">
      <span className="drive-strip-text">
        This link asks to join the collaboration room <strong>{roomName(room)}</strong> on <strong>{relayOf(url)}</strong>. If
        the room holds a model, it opens here in place of yours. If it is empty, everyone in the room will see and can change the model
        you have open here. The relay sees what the room holds{secret !== undefined ? ', and gets the secret you typed' : ''}. Join only if you know who sent it.
      </span>
      <span className="drive-strip-actions">
        <button data-testid="collab-invite-join" onClick={() => driveGuard('Join room', 'dirty', () => connectCollab(room, url, secret))}>
          Join and share
        </button>
        <button data-testid="collab-invite-decline" onClick={() => useAppStore.setState((s) => ({ collab: { ...s.collab, invite: null } }))}>
          Do not join
        </button>
      </span>
    </div>
  );
}
