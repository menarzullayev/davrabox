import { Encryption_Type, type Room } from 'livekit-client';

/**
 * True when an incoming data packet or stream must be dropped before it is decoded: this client is in an end-to-end
 * encrypted meeting and the message did not arrive encrypted. The media server can add plaintext messages of its own,
 * so an encrypted meeting shows only what was encrypted by a participant.
 */
export function isPlaintextInE2ee(room: Pick<Room, 'isE2EEEnabled'>, encryptionType?: Encryption_Type): boolean {
  return room.isE2EEEnabled && encryptionType !== Encryption_Type.GCM;
}
