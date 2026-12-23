import type { AudioCaptureOptions, ReconnectPolicy, TrackPublishDefaults, TrackPublishOptions, VideoEncoding } from 'livekit-client';

// Publish settings of a call that differ from the SDK's defaults, kept apart from Call.tsx so they can be tested.
// Plain numbers are used instead of the SDK's preset objects so that nothing here depends on the SDK at run time.
//
// The microphone keeps the SDK's defaults on purpose: Opus at 48 kbit/s (full-band, clear speech), DTX (no packets in
// silence) and RED (each packet also carries the previous one, so a single lost packet is not heard; the SDK turns RED
// off by itself in end-to-end encrypted rooms). They are not set in the room's publish defaults because a value set
// there would also apply to the shared tab's stereo sound, where DTX and RED are wrong (see screenAudioPublishOptions).
// The camera keeps the SDK's 'maintain-framerate': faces stay fluid and lips in sync, the picture gets softer instead
// of choppy on a weak link.

/**
 * Shared screens: documents and code need sharp text more than motion. 3 Mbit/s at up to 15 frames a second (the SDK's
 * default is 2.5 Mbit/s) lets small text settle crisply soon after scrolling; on a weak link the encoder keeps the
 * resolution and drops frames (the SDK's default for screens), so text stays readable.
 */
export const SCREEN_SHARE_ENCODING: VideoEncoding = { maxBitrate: 3_000_000, maxFramerate: 15 };

/**
 * Publish options for the shared tab's sound (a video, music): stereo at a higher Opus bitrate, no DTX (it would cut
 * quiet passages of music) and no RED (it doubles the bitrate of an already large stream).
 */
export const SCREEN_AUDIO_PUBLISH: Pick<TrackPublishOptions, 'audioPreset' | 'dtx' | 'red'> = {
  audioPreset: { maxBitrate: 96_000 },
  dtx: false,
  red: false,
};

/**
 * A video or an animation on the shared screen: smooth motion matters more than the finest text, so 30 frames a second with a
 * little more bandwidth, and on a weak link the picture gets softer instead of choppy.
 */
export const SCREEN_MOTION_PUBLISH: Pick<TrackPublishOptions, 'screenShareEncoding' | 'degradationPreference'> = {
  screenShareEncoding: { maxBitrate: 4_000_000, maxFramerate: 30 },
  degradationPreference: 'maintain-framerate',
};

/**
 * How many real pixels to ask for per CSS pixel of a tile. The SDK asks for one unless the screen has more than two, so a
 * laptop at 125-200 % or a phone with exactly two showed a stretched, soft picture. Two is the ceiling: more is not visible
 * at arm's length and only costs data and battery.
 */
export function pixelDensity(ratio: number = globalThis.devicePixelRatio): number {
  return Number.isFinite(ratio) ? Math.min(2, Math.max(1, ratio)) : 1;
}

/** The microphone's settings with noise suppression on or off. The chosen microphone is named, or the browser would go back to its default one. */
export function micOptions(noiseSuppression: boolean, deviceId: string | undefined): AudioCaptureOptions {
  return { noiseSuppression, echoCancellation: true, autoGainControl: true, ...(deviceId ? { deviceId: { ideal: deviceId } } : {}) };
}

/** The camera's publish defaults: `hd` is true on desktops (Full HD camera) and false on phones (720p, they run hot). */
export function cameraEncoding(hd: boolean): VideoEncoding {
  return hd ? { maxBitrate: 3_000_000, maxFramerate: 30 } : { maxBitrate: 1_700_000, maxFramerate: 30 };
}

/** Everything of the room's publish defaults except the camera's simulcast layers (those need the SDK's presets). */
export function publishDefaults(hd: boolean): Pick<TrackPublishDefaults, 'videoEncoding' | 'screenShareEncoding'> {
  return { videoEncoding: cameraEncoding(hd), screenShareEncoding: SCREEN_SHARE_ENCODING };
}

/** Quick tries first, then one about every seven seconds: 45 of them, some five minutes. */
const RECONNECT_DELAYS_MS = [0, 300, 1200, 2700, 4800];
const RECONNECT_STEADY_MS = 7000;
export const RECONNECT_TRIES = 45;

/**
 * How long a broken connection is retried before the call ends. The SDK gives up after ten tries (under a minute), which is a
 * lift, a tunnel or a router restart; here the call comes back by itself for about five minutes. The delays vary by half
 * either way, so a whole meeting does not come back in the same instant.
 */
export function patientReconnect(random: () => number = Math.random): ReconnectPolicy {
  return {
    nextRetryDelayInMs: ({ retryCount }) => {
      if (retryCount >= RECONNECT_TRIES) return null;
      if (retryCount === 0) return random() * 500;
      return Math.round((RECONNECT_DELAYS_MS[retryCount] ?? RECONNECT_STEADY_MS) * (0.5 + random()));
    },
  };
}
