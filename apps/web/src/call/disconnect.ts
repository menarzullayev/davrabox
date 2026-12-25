import { DisconnectReason } from 'livekit-client';
import type { Key } from '../i18n';

/** Why the server closed the room (it writes `closing` into the room metadata just before; api `signup/room-sweeper.ts`). */
const CLOSED: Record<string, Key> = { time_limit: 'callTimeLimit', suspended: 'callSuspended' };
function closing(metadata: string | undefined): string {
  try {
    const m: unknown = metadata ? JSON.parse(metadata) : null;
    const c = m && typeof m === 'object' ? (m as { closing?: unknown }).closing : null;
    return typeof c === 'string' ? c : '';
  } catch {
    return '';
  }
}

/**
 * What the person is told on the screen they land on after the room closed without them pressing Leave. Leaving on purpose
 * (or a room the app itself replaced) says nothing; every other reason is named, so nobody is sent home without a word.
 */
export function leaveNotice(reason: DisconnectReason | undefined, metadata?: string): Key | null {
  switch (reason) {
    case DisconnectReason.CLIENT_INITIATED:
      return null;
    case DisconnectReason.ROOM_DELETED:
      return CLOSED[closing(metadata)] ?? 'meetingEndedByHost';
    case DisconnectReason.PARTICIPANT_REMOVED:
      return 'callRemoved';
    case DisconnectReason.DUPLICATE_IDENTITY:
      return 'callDuplicate';
    default:
      return 'callLost';
  }
}
