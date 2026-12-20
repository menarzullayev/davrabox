import type { Encryption_Type, Participant, RemoteParticipant, Room } from 'livekit-client';
import { isPlaintextInE2ee } from '../../e2ee/inbound';
import { decode, type CtlOp, type Reaction } from '../../signals';
import { accepts, type RoomPolicy } from '../policy';

/** What a data-channel packet means for this screen, after every receiver-side rule has been applied. */
export type Inbound =
  | { kind: 'chat'; from: string; text: string; priv: boolean; msgId?: string }
  | { kind: 'file'; from: string; file: { id: string; name: string; size: number }; priv: boolean; msgId?: string }
  | { kind: 'hand'; id: string; up: boolean }
  | { kind: 'react'; id: string; e: Reaction }
  | { kind: 'ctl'; op: CtlOp };

export const isManagerAttr = (p: Participant | undefined): boolean => ['host', 'cohost'].includes(p?.attributes?.['role'] ?? '');

/**
 * The one place a data-channel packet is judged. The plaintext drop of an encrypted meeting comes first (the media
 * server can add plaintext messages of its own); then the shape (decode), and then the host's rules from the room metadata.
 * The sender is the SFU-verified participant, never anything from the payload; the sender's role is the server-written
 * attribute. Returns null for everything that must not be shown or acted on.
 */
export function receive(
  room: Pick<Room, 'isE2EEEnabled'>,
  payload: Uint8Array,
  participant: RemoteParticipant | undefined,
  topic: string | undefined,
  encryptionType: Encryption_Type | undefined,
  rules: { policy: RoomPolicy; meManager: boolean },
): Inbound | null {
  if (!participant || isPlaintextInE2ee(room, encryptionType)) return null;
  const sig = decode(payload);
  if (!sig) return null;
  const id = participant.identity;
  const from = { manager: isManagerAttr(participant) };
  const me = { manager: rules.meManager };
  const pol = rules.policy;
  const priv = topic === 'chat-private';
  if (sig.t === 'chat' && !accepts(pol, priv ? 'private' : 'chat', from, me)) return null;
  if (sig.t === 'file' && !accepts(pol, priv ? 'private' : 'chat', from, me, true)) return null;
  // Only the host side may ask; the role comes from the server-written attribute, never from the message.
  if (sig.t === 'ctl') return from.manager ? { kind: 'ctl', op: sig.op } : null;
  if (sig.t !== 'chat' && sig.t !== 'file' && sig.t !== 'hand' && !accepts(pol, 'reaction', from, me)) return null;
  const name = participant.name || id;
  const mid = (sig.t === 'chat' || sig.t === 'file') && sig.i ? { msgId: sig.i } : {};
  if (sig.t === 'chat') return { kind: 'chat', from: name, text: sig.text, priv, ...mid };
  if (sig.t === 'file') return { kind: 'file', from: name, file: { id: sig.id, name: sig.name, size: sig.size }, priv, ...mid };
  if (sig.t === 'hand') return { kind: 'hand', id, up: sig.up };
  return { kind: 'react', id, e: sig.e };
}
