import type { RoomServiceClient } from 'livekit-server-sdk';

/**
 * How long a room waits for people, in seconds. `departureTimeout` counts from the moment the last person drops out: the media
 * server's default of 20 seconds ended a meeting whose people all lost the network for a moment (one office, one router).
 */
export const ROOM_WAITS = { emptyTimeout: 300, departureTimeout: 300 } as const;

/**
 * Read-modify-write of a LiveKit room's metadata JSON: other keys (the recording flag, the spotlight) are kept; a null
 * value removes the key. Used by the member and the guest join paths, so the host's rules (the "policy" key) are in the
 * room whoever opens it first.
 */
export async function mergeRoomMetadata(rooms: Pick<RoomServiceClient, 'listRooms' | 'updateRoomMetadata'>, room: string, patch: Record<string, unknown>): Promise<void> {
  const [existing] = await rooms.listRooms([room]);
  if (!existing) throw new Error('requested room does not exist');
  let meta: Record<string, unknown> = {};
  try {
    const parsed: unknown = existing.metadata ? JSON.parse(existing.metadata) : {};
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) meta = parsed as Record<string, unknown>;
  } catch {
    /* not JSON: replaced */
  }
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined) delete meta[k];
    else meta[k] = v;
  }
  await rooms.updateRoomMetadata(room, JSON.stringify(meta));
}

/** The room metadata JSON as an object ({} when the room does not exist or the metadata is not a JSON object). */
export async function readRoomMetadata(rooms: Pick<RoomServiceClient, 'listRooms'>, room: string): Promise<Record<string, unknown>> {
  try {
    const [existing] = await rooms.listRooms([room]);
    const parsed: unknown = existing?.metadata ? JSON.parse(existing.metadata) : {};
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const IDENTITY_KEY = /^[A-Za-z0-9:_-]{1,80}$/;

/** The `rec` key of the room metadata (who makes a local recording now): identity -> { n: name, p: paused }. Strict. */
export function parseLocalRecorders(v: unknown): Map<string, { n: string; p?: true }> {
  const out = new Map<string, { n: string; p?: true }>();
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return out;
  for (const [id, e] of Object.entries(v as Record<string, unknown>).slice(0, 50)) {
    if (!IDENTITY_KEY.test(id) || typeof e !== 'object' || e === null) continue;
    const o = e as Record<string, unknown>;
    out.set(id, { n: typeof o['n'] === 'string' ? o['n'].slice(0, 80) : '', ...(o['p'] === true ? { p: true as const } : {}) });
  }
  return out;
}
