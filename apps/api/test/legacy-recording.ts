import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import type { Pool } from 'pg';
import { newDataKeyWith, type KeyWrapper } from '../src/files/crypto.js';
import { encryptStream } from '../src/recording/recording-crypto.js';
import type { ObjectStore } from '../src/recording/recording.service.js';

// The server records nothing any more (recordings are made in the browser), so the tests of the legacy list, download,
// delete and retention paths build a stored recording here the way the old server recorder left it: an envelope-encrypted
// object in the recordings bucket and a 'ready' row whose data key is wrapped by the given key (platform or customer).

export class MemStore implements ObjectStore {
  objects = new Map<string, Buffer>();
  async get(key: string): Promise<Readable> {
    const o = this.objects.get(key);
    if (!o) throw new Error('NoSuchKey');
    return Readable.from([o]);
  }
  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }
}

async function drain(s: Readable): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const p of s) parts.push(p as Buffer);
  return Buffer.concat(parts);
}

/** Stores one finished recording of `meetingId` (owner connection: bypasses RLS). Returns its id and object key. */
export async function seedRecording(
  owner: Pool,
  store: MemStore,
  wrapper: KeyWrapper,
  o: { orgId: string; meetingId: string; startedBy: string; plain: Buffer; status?: 'ready' | 'failed' | 'active' },
): Promise<{ id: string; objectKey: string; stagingKey: string }> {
  const id = randomUUID();
  const objectKey = `${o.orgId}/${o.meetingId}/${id}.enc`;
  const stagingKey = `staging/${o.orgId}/${o.meetingId}/${id}.mp4`;
  const status = o.status ?? 'ready';
  let wrapped: string | null = null;
  if (status === 'ready') {
    const { dataKey, wrappedKey } = await newDataKeyWith(wrapper, id);
    store.objects.set(objectKey, await drain(Readable.from([o.plain]).pipe(encryptStream(dataKey, id))));
    wrapped = wrappedKey;
  }
  await owner.query(
    `INSERT INTO recordings (id, org_id, meeting_id, status, staging_key, object_key, wrapped_key, kek_id, started_by, ended_at, size_bytes)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CASE WHEN $4 = 'active' THEN NULL ELSE now() END, $10)`,
    [id, o.orgId, o.meetingId, status, stagingKey, objectKey, wrapped, status === 'ready' ? wrapper.kekId : null, o.startedBy, status === 'ready' ? o.plain.length : null],
  );
  return { id, objectKey, stagingKey };
}
