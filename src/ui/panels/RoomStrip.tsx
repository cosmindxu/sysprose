/**
 * RoomStrip — what a page in a collaboration room must say without being asked: that it is cut off, so nobody gets its
 * edits, or that the room holds elements it cannot read.
 */
import { roomName, useAppStore } from '../store';

export function RoomStrip(): JSX.Element | null {
  const { phase, connected, room, unread, refused } = useAppStore((s) => s.collab);
  const leave = useAppStore((s) => s.disconnectCollab);
  if (phase !== 'in' || (connected && !unread)) return null;
  return (
    <>
      {!connected && (
        <div className="drive-strip" data-testid="room-cut-off" role="alert">
          <span className="drive-strip-text">
            No connection to the room <strong>{roomName(room)}</strong>
            {refused === true
              ? ': the relay refused this page, its secret is missing or wrong. What you change now stays on this page.'
              : '. What you change now stays on this page, and goes to the room when the connection is back. What the others change meanwhile is not shown.'}
          </span>
          <span className="drive-strip-actions">
            <button data-testid="room-leave" onClick={() => leave()}>
              Leave the room
            </button>
          </span>
        </div>
      )}
      {!!unread && (
        <div className="drive-strip" data-testid="room-unread" role="status">
          <span className="drive-strip-text">
            {unread === 1 ? '1 element of this room cannot be read and is' : `${unread} elements of this room cannot be read and are`} left
            out here.
          </span>
        </div>
      )}
    </>
  );
}
