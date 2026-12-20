import { Encryption_Type } from 'livekit-client';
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
