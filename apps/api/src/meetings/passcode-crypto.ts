import { hkdfSync } from 'node:crypto';
import { gcmDecrypt, gcmEncrypt } from '../files/crypto.js';

/**
 * Meeting passcodes kept recoverable for the host (and co-hosts), the way other meeting apps let the host look the
 * passcode up later. The argon2 hash next to it stays the only thing joins are checked against; this copy is
 * AES-256-GCM under an application key with the meeting id as additional authenticated data, so a value copied to
 * another meeting does not decrypt.
 *
 * Key: PASSCODE_KEY (base64 of 32 bytes) when set, otherwise a key derived (HKDF-SHA256) from FILE_MASTER_KEY, so a
 * deployment that already has the file master key needs no new secret. Without either, nothing is stored and hosts
 * see only "has a passcode", as before.
 */
export type PasscodeKey = Buffer;

const INFO = Buffer.from('davrabox meeting passcode v1', 'utf8');

export function passcodeKeyFrom(cfg: { PASSCODE_KEY?: string; FILE_MASTER_KEY?: string }): PasscodeKey | null {
  if (cfg.PASSCODE_KEY) {
    const k = Buffer.from(cfg.PASSCODE_KEY, 'base64');
    if (k.length !== 32) throw new Error('PASSCODE_KEY must be 32 bytes, base64 encoded');
    return k;
  }
  if (cfg.FILE_MASTER_KEY) {
    const master = Buffer.from(cfg.FILE_MASTER_KEY, 'base64');
    if (master.length !== 32) throw new Error('FILE_MASTER_KEY must be 32 bytes, base64 encoded');
    return Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), INFO, 32));
  }
  return null;
}

const aad = (meetingId: string) => Buffer.from(`meeting-passcode:${meetingId}`, 'utf8');

export function sealPasscode(key: PasscodeKey, meetingId: string, passcode: string): string {
  return gcmEncrypt(key, Buffer.from(passcode, 'utf8'), aad(meetingId)).toString('base64');
}

/** The passcode, or null when there is none, no key, or the value does not authenticate (wrong key, other meeting). */
export function openPasscode(key: PasscodeKey | null, meetingId: string, sealed: string | null | undefined): string | null {
  if (!key || !sealed) return null;
  try {
    return gcmDecrypt(key, Buffer.from(sealed, 'base64'), aad(meetingId)).toString('utf8');
  } catch {
    return null;
  }
}
