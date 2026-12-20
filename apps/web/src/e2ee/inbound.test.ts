import { Encryption_Type } from 'livekit-client';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isPlaintextInE2ee } from './inbound';

const e2eeRoom = { isE2EEEnabled: true };
const plainRoom = { isE2EEEnabled: false };

describe('isPlaintextInE2ee', () => {
  it('drops a plaintext packet in an E2EE meeting', () => {
    expect(isPlaintextInE2ee(e2eeRoom, Encryption_Type.NONE)).toBe(true);
    expect(isPlaintextInE2ee(e2eeRoom, undefined)).toBe(true);
  });

  it('handles an encrypted packet in an E2EE meeting', () => {
    expect(isPlaintextInE2ee(e2eeRoom, Encryption_Type.GCM)).toBe(false);
  });

  it('handles a plaintext packet in a meeting without E2EE', () => {
    expect(isPlaintextInE2ee(plainRoom, Encryption_Type.NONE)).toBe(false);
    expect(isPlaintextInE2ee(plainRoom, undefined)).toBe(false);
  });
});

describe('installed livekit-client', () => {
  it('tags encrypted data packets as GCM, so the drop above keeps them (patches/livekit-client@2.26.3.patch or upstream)', () => {
    const esm = readFileSync('node_modules/livekit-client/dist/livekit-client.esm.mjs', 'utf8');
    expect(esm).toMatch(/new EncryptedPacket\(\{\s*encryptionType: Encryption_Type\.GCM,/);
  });
});
