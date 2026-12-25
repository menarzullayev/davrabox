import type { RoomServiceClient } from 'livekit-server-sdk';

/**
 * How long a room waits for people, in seconds. `departureTimeout` counts from the moment the last person drops out: the media
 * server's default of 20 seconds ended a meeting whose people all lost the network for a moment (one office, one router).
 */
export const ROOM_WAITS = { emptyTimeout: 300, departureTimeout: 300 } as const;

/** When the room opened and, where the plan has a limit, when it is closed: the call screen's clock, the same for members and guests. */
export function roomClock(room: unknown, maxMinutes: number | null | undefined): { startedAt?: string; endsAt?: string } {
  const created = Number((room as { creationTime?: bigint | number } | undefined)?.creationTime ?? 0) * 1000;
  if (!(created > 0)) return {};
  return { startedAt: new Date(created).toISOString(), ...(maxMinutes ? { endsAt: new Date(created + maxMinutes * 60_000).toISOString() } : {}) };
}

/**
 * Read-modify-write of a LiveKit room's metadata JSON: other keys (the recording flag, the spotlight) are kept; a null
 * value removes the key. Used by the member and the guest join paths, so the host's rules (the "policy" key) are in the
 * room whoever opens it first.
 */
export type MetadataPatch = Record<string, unknown> | ((current: Record<string, unknown>) => Record<string, unknown> | Promise<Record<string, unknown>>);

/** The last write of each room that is still on its way: LiveKit replaces the whole text, so writes to one room go one by one. */
const writing = new Map<string, Promise<void>>();

/**
 * A `patch` that depends on what is there now is a function: it gets the metadata read inside the queue, so two changes made at
 * the same moment (a lock and somebody joining) both survive. The queue is this process's: production runs one API container;
 * several of them would need a database lock here.
 */
export function mergeRoomMetadata(rooms: Pick<RoomServiceClient, 'listRooms' | 'updateRoomMetadata'>, room: string, patch: MetadataPatch): Promise<void> {
  const run = (writing.get(room) ?? Promise.resolve()).catch(() => undefined).then(() => mergeNow(rooms, room, patch));
  writing.set(room, run);
  const done = () => {
    if (writing.get(room) === run) writing.delete(room);
  };
  run.then(done, done);
  return run;
}

async function mergeNow(rooms: Pick<RoomServiceClient, 'listRooms' | 'updateRoomMetadata'>, room: string, patch: MetadataPatch): Promise<void> {
  const [existing] = await rooms.listRooms([room]);
  if (!existing) throw new Error('requested room does not exist');
  let meta: Record<string, unknown> = {};
  try {
    const parsed: unknown = existing.metadata ? JSON.parse(existing.metadata) : {};
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) meta = parsed as Record<string, unknown>;
  } catch {
    /* not JSON: replaced */
  }
  for (const [k, v] of Object.entries(typeof patch === 'function' ? await patch(meta) : patch)) {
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
