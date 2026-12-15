/**
 * Who is recording, as every participant learns it. Two sources, so the red badge is there at once and for late joiners:
 * - the data channel (topic `rec`, reliable): the recorder says on / paused / off when it changes, and tells each newcomer.
 *   The sender is the SFU-verified participant, never a name in the payload, so a participant can only speak for itself;
 * - the room metadata `rec` map that the server writes (identity -> { n: name, p: paused }), so someone joining later, or an
 *   older app, sees it too, and nobody can hide somebody else's recording.
 * Only people who are in the room count: a recorder whose browser crashed disappears with them.
 */
export const REC_TOPIC = 'rec';

export type RecWire = 'on' | 'paused' | 'off';
export interface RecSignal {
  t: 'rec';
  s: RecWire;
}

export function encodeRec(s: RecWire): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(JSON.stringify({ t: 'rec', s } satisfies RecSignal));
}

export function decodeRec(bytes: Uint8Array): RecWire | null {
  if (bytes.byteLength === 0 || bytes.byteLength > 256) return null;
  try {
    const v: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (typeof v !== 'object' || v === null) return null;
    const o = v as Record<string, unknown>;
    return o.t === 'rec' && (o.s === 'on' || o.s === 'paused' || o.s === 'off') ? o.s : null;
  } catch {
    return null;
  }
}

const IDENTITY = /^[A-Za-z0-9:_-]{1,80}$/;

function metaObject(metadata: string | undefined | null): Record<string, unknown> | null {
  if (!metadata || metadata.length > 16_384) return null;
  try {
    const v: unknown = JSON.parse(metadata);
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The server-written `rec` map: identity -> paused. */
export function parseMetaRecorders(metadata: string | undefined | null): Map<string, boolean> {
  const out = new Map<string, boolean>();
  const rec = metaObject(metadata)?.rec;
  if (typeof rec !== 'object' || rec === null || Array.isArray(rec)) return out;
  for (const [id, e] of Object.entries(rec as Record<string, unknown>).slice(0, 50)) {
    if (!IDENTITY.test(id) || typeof e !== 'object' || e === null) continue;
    out.set(id, (e as Record<string, unknown>).p === true);
  }
  return out;
}

/**
 * A recording stored by the server before recordings moved to the browser: the old `recording` flag without a `rec` map.
 * (Local recordings set both, so older apps still show their badge.)
 */
export function legacyServerRecording(metadata: string | undefined | null): boolean {
  const m = metaObject(metadata);
  return !!m && m.recording === true && !('rec' in m);
}

export interface Recorder {
  id: string;
  name: string;
  paused: boolean;
}

/**
 * Everybody recording now: the server's map and what the data channel said (the more recent word of the recorder itself
 * wins for that person: "off" hides an entry the server has not cleared yet), limited to people in the room.
 */
export function currentRecorders(meta: Map<string, boolean>, live: Map<string, RecWire>, nameOf: (id: string) => string | undefined): Recorder[] {
  const out: Recorder[] = [];
  const ids = new Set([...meta.keys(), ...live.keys()]);
  for (const id of ids) {
    const name = nameOf(id);
    if (name === undefined) continue;
    const said = live.get(id);
    if (said === 'off') continue;
    const paused = said ? said === 'paused' : meta.get(id) === true;
    out.push({ id, name, paused });
  }
  return out;
}
