import type { Room } from 'livekit-client';
import { t, type Lang } from '../i18n';
import { copyJoinLink, fullJoinLink } from '../home/copyLink';
import { formatCode } from '../home/logic';
import type { DevicesControl } from './DeviceBlock';
import { readDevice, writeDevice } from './device-choice';
import type { InviteInfo } from './InviteBlock';
import { isLive } from './local-recording/pure';
import type { LocalRecording } from './local-recording/useLocalRecording';
import type { RecordingView } from './types';

/** "Firewall mode": all media goes through the TURN relay (shown as a mark in the More panel). */
export function relayMode(): boolean {
  try {
    return localStorage.getItem('relayMode') === '1';
  } catch {
    return false; // storage unavailable
  }
}

/** The invite block (code, link, copy buttons) for members; guests cannot invite. */
export function inviteInfo(code: string, title: string): InviteInfo {
  return {
    code: formatCode(code),
    title,
    link: () => fullJoinLink(location.origin, code),
    copyLink: () => copyJoinLink(location.origin, code),
    copyCode: async () => {
      try {
        await navigator.clipboard.writeText(code);
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** The device pickers, once the room is up and the browser can switch devices. */
export function deviceControl(room: Room | null): DevicesControl | undefined {
  if (!room || typeof room.switchActiveDevice !== 'function') return undefined;
  return {
    canPickSpeaker: typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype,
    list: async (kind) => (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === kind && d.deviceId).map((d) => ({ id: d.deviceId, label: d.label })),
    active: (kind) => room.getActiveDevice(kind),
    pick: async (kind, id) => {
      if (!(await room.switchActiveDevice(kind, id, true))) throw new Error('device');
      writeDevice(kind, id);
    },
  };
}

/** Sound goes to the speaker picked last time, when it is still there (there is no "ideal" for a speaker). */
export async function restoreSpeaker(room: Room): Promise<void> {
  const id = readDevice('audiooutput');
  const devices = id ? deviceControl(room) : undefined;
  if (!id || !devices?.canPickSpeaker) return;
  try {
    if ((await devices.list('audiooutput')).some((d) => d.id === id)) await room.switchActiveDevice('audiooutput', id);
  } catch {
    /* the default speaker stays */
  }
}

/** Recording as the call screen shows it (everyone sees who records; the control is for those the host allowed). */
export function recordingView(rec: LocalRecording, o: { lang: Lang; mayRecord: boolean; guest: boolean; onAsk(): void; onLocked(): void }): RecordingView {
  const mine = isLive(rec.state) || rec.state === 'stopping';
  const by = [...rec.others.map((r) => ({ name: r.name, paused: r.paused })), ...(isLive(rec.state) ? [{ name: t(o.lang, 'you'), paused: rec.state === 'paused' }] : [])];
  return {
    on: by.length > 0 || rec.legacy,
    by,
    mine,
    busy: rec.state === 'starting' || rec.state === 'stopping',
    onToggle: o.mayRecord && rec.supported ? () => (mine ? void rec.stop() : o.onAsk()) : undefined,
    unsupported: o.mayRecord && !rec.supported,
    onLocked: !o.mayRecord && !o.guest && rec.supported ? o.onLocked : undefined,
  };
}
