import { DisconnectReason } from 'livekit-client';
import type { Key } from '../i18n';

/**
 * What the person is told on the screen they land on after the room closed without them pressing Leave. Leaving on purpose
 * (or a room the app itself replaced) says nothing; every other reason is named, so nobody is sent home without a word.
 */
export function leaveNotice(reason: DisconnectReason | undefined): Key | null {
  switch (reason) {
    case DisconnectReason.CLIENT_INITIATED:
      return null;
    case DisconnectReason.ROOM_DELETED:
      return 'meetingEndedByHost';
    case DisconnectReason.PARTICIPANT_REMOVED:
      return 'callRemoved';
    case DisconnectReason.DUPLICATE_IDENTITY:
      return 'callDuplicate';
    default:
      return 'callLost';
  }
}
