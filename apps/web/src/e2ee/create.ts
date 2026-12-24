import type { Meeting } from '../api';

/**
 * Creates a meeting. The server makes every new meeting end-to-end encrypted, and the browsers exchange the keys in the call, so
 * there is nothing to choose, make or keep here. An answer that says otherwise is refused and that meeting is cancelled: a person
 * who was told "encrypted" never lands in a plain meeting (decision 142).
 */
export async function createEncrypted(make: () => Promise<Meeting>, cancel: (code: string) => Promise<unknown>): Promise<Meeting> {
  const m = await make();
  if (!m.e2ee) {
    await cancel(m.code).catch(() => undefined);
    throw new Error('the server created the meeting without end-to-end encryption');
  }
  return m;
}
