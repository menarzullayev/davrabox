import { describe, expect, it } from 'vitest';
import { cameraEncoding, micOptions, patientReconnect, pixelDensity, publishDefaults, RECONNECT_TRIES, SCREEN_AUDIO_PUBLISH, SCREEN_MOTION_PUBLISH, SCREEN_SHARE_ENCODING } from './media-options';

describe('media options', () => {
  it('sends the camera at 3 Mbit/s on desktops and 1.7 Mbit/s on phones, both at 30 frames a second', () => {
    expect(cameraEncoding(true)).toEqual({ maxBitrate: 3_000_000, maxFramerate: 30 });
    expect(cameraEncoding(false)).toEqual({ maxBitrate: 1_700_000, maxFramerate: 30 });
  });

  it('gives shared screens more bits than the SDK default, at a frame rate suited to documents', () => {
    expect(SCREEN_SHARE_ENCODING.maxBitrate).toBeGreaterThan(2_500_000);
    expect(SCREEN_SHARE_ENCODING.maxFramerate).toBe(15);
    expect(publishDefaults(true)).toEqual({ videoEncoding: cameraEncoding(true), screenShareEncoding: SCREEN_SHARE_ENCODING });
  });

  it('sends shared tab sound as music: high bitrate, no DTX, no RED', () => {
    expect(SCREEN_AUDIO_PUBLISH).toEqual({ audioPreset: { maxBitrate: 96_000 }, dtx: false, red: false });
  });

  it('leaves the microphone to the SDK defaults (DTX and RED stay on for speech)', () => {
    const d = publishDefaults(false) as Record<string, unknown>;
    expect(d['dtx']).toBeUndefined();
    expect(d['red']).toBeUndefined();
    expect(d['audioPreset']).toBeUndefined();
  });

  it('retries a broken connection for about five minutes before the call ends', () => {
    const p = patientReconnect(() => 0.5);
    const at = (retryCount: number) => p.nextRetryDelayInMs({ retryCount, elapsedMs: 0 });
    let total = 0;
    for (let i = 0; i < RECONNECT_TRIES; i++) total += at(i)!;
    expect(at(1)).toBe(300);
    expect(total).toBeGreaterThan(4.5 * 60_000);
    expect(total).toBeLessThan(6 * 60_000);
    expect(at(RECONNECT_TRIES)).toBeNull();
  });

  it('asks for a sharp picture on dense screens, never more than two pixels per point', () => {
    expect([1, 1.5, 2, 3, NaN].map((r) => pixelDensity(r))).toEqual([1, 1.5, 2, 2, 1]);
  });

  it('switching noise suppression stays on the chosen microphone', () => {
    expect(micOptions(false, 'usb-mic')).toMatchObject({ noiseSuppression: false, echoCancellation: true, deviceId: { ideal: 'usb-mic' } });
    expect(micOptions(true, undefined)).not.toHaveProperty('deviceId');
  });

  it('a shared video keeps its motion', () => {
    expect(SCREEN_MOTION_PUBLISH).toMatchObject({ screenShareEncoding: { maxFramerate: 30 }, degradationPreference: 'maintain-framerate' });
  });
});
