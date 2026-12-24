import { Track } from 'livekit-client';
import { ApiError, api } from '../../api';
import { MAX_FILE_BYTES, cleanChatText, type Reaction, type Signal } from '../../signals';
import { startCallService } from '../../platform/call-service';
import { mediaErrorText } from '../../platform/capacitor';
import { fmt } from '../announcer';
import { fileErrorKey } from '../fileErrors';
import { micOptions, SCREEN_AUDIO_PUBLISH, SCREEN_MOTION_PUBLISH } from '../media-options';
import { maySend } from '../policy';
import { displayMediaOptions, type ShareChoice } from '../ShareDialog';
import { t } from '../../i18n';
import type { CallSession } from './CallSession';
import { isManagerAttr } from './inbound';

/**
 * What the person can do in the call, written against a session: every function reads the state at the moment it runs
 * (never a value captured at render), so nothing here can act on a stale screen.
 */
export function createActions(s: CallSession) {
  const manages = () => s.state.role !== 'member';
  const nameOf = (id: string) => {
    const p = s.state.participants.find((x) => x.identity === id);
    return p ? p.name || p.identity : id;
  };

  const toggleHand = async (): Promise<void> => {
    const up = !s.state.myHand;
    s.store.patch({ myHand: up });
    await s.send({ t: 'hand', up });
  };

  const toggle = async (kind: 'mic' | 'cam'): Promise<void> => {
    const room = s.room;
    if (!room || s.inflight.has(kind)) return;
    const { mic, cam, myPub, myHand } = s.state;
    // Microphones closed by the host side: the button raises the hand instead (Zoom's "Ask to speak").
    if (kind === 'mic' && !mic && !myPub.mic && !manages()) {
      if (!myHand) void toggleHand();
      s.say(s.tr('nNoTalk'));
      return;
    }
    s.inflight.add(kind);
    s.selfMuting = true;
    try {
      if (kind === 'mic') {
        await room.localParticipant.setMicrophoneEnabled(!mic);
        if (!mic) startCallService(); // Android: the background protection covers a permission given only now
        s.store.patch({ mic: !mic });
      } else {
        await room.localParticipant.setCameraEnabled(!cam);
        if (!cam) startCallService();
        s.store.patch({ cam: !cam }); // the effects are re-applied to the new camera track by the camera-effects effect
      }
    } catch (e) {
      s.fail(mediaErrorText(s.inputs.lang, undefined, e));
    } finally {
      s.selfMuting = false;
      s.inflight.delete(kind);
    }
  };

  /** Stops a running share, or says why it cannot start, or (`onAsk`, at once) lets the person choose what to share. */
  const toggleShare = async (onAsk: () => void): Promise<void> => {
    const room = s.room;
    if (!room) return;
    if (s.state.sharing) {
      await room.localParticipant.setScreenShareEnabled(false).catch(() => undefined);
      s.store.patch({ sharing: false, shareSurface: null });
      return;
    }
    if (!manages() && !s.state.myPub.screen) {
      s.say(s.tr('nNoShare'));
      return;
    }
    // One share at a time (as in Zoom): the host side can stop the other one from the person's menu.
    const other = s.state.participants.find((x) => !x.isLocal && x.getTrackPublication(Track.Source.ScreenShare));
    if (other) {
      s.fail(fmt(s.tr('shBusy'), { name: other.name || other.identity }));
      return;
    }
    onAsk();
  };

  /** Opens the browser's picker for the chosen kind and publishes the result (replacing a running share). */
  const startShare = async (choice: ShareChoice, motion = false, sound?: boolean): Promise<void> => {
    const room = s.room;
    if (!room || s.inflight.has('share')) return;
    s.inflight.add('share');
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia(displayMediaOptions(choice, motion, sound));
      const video = stream.getVideoTracks()[0];
      const audio = stream.getAudioTracks()[0];
      if (!video) throw new Error('no video');
      if (motion) video.contentHint = 'motion';
      else if (choice !== 'monitor') video.contentHint = 'detail';
      if (room.localParticipant.getTrackPublication(Track.Source.ScreenShare)) await room.localParticipant.setScreenShareEnabled(false);
      await room.localParticipant.publishTrack(video, { source: Track.Source.ScreenShare, name: 'screen', ...(motion ? SCREEN_MOTION_PUBLISH : {}) });
      if (audio) {
        // The picture is already published: a refused sound must not take the share down with it (a stopped but still
        // published picture would freeze for everyone while this screen says nothing is shared).
        try {
          await room.localParticipant.publishTrack(audio, { source: Track.Source.ScreenShareAudio, name: 'screen-audio', ...SCREEN_AUDIO_PUBLISH });
        } catch {
          audio.stop();
        }
      }
      s.store.patch({ sharing: true, shareSurface: (video.getSettings() as { displaySurface?: string }).displaySurface ?? choice });
    } catch (e) {
      stream?.getTracks().forEach((tr) => tr.stop());
      // Closing the picker is a choice, not an error; anything else (not supported, blocked by policy) is said.
      const name = e instanceof Error ? e.name : '';
      if (name !== 'NotAllowedError' && name !== 'AbortError') s.fail(s.tr('clShareFailed'));
    } finally {
      s.inflight.delete('share');
    }
  };

  const readNoise = (): void => {
    const v = s.room?.localParticipant.getTrackPublication(Track.Source.Microphone)?.audioTrack?.mediaStreamTrack.getSettings().noiseSuppression;
    s.store.patch({ noiseOn: typeof v === 'boolean' ? v : null });
  };
  const toggleNoise = async (): Promise<void> => {
    const track = s.room?.localParticipant.getTrackPublication(Track.Source.Microphone)?.audioTrack;
    if (!track) return;
    try {
      const now = track.mediaStreamTrack.getSettings();
      await track.restartTrack(micOptions(!(now.noiseSuppression ?? true), now.deviceId));
      readNoise();
    } catch {
      s.fail(mediaErrorText(s.inputs.lang));
    }
  };

  /** True when the message went out (the draft can be cleared); false when it was refused or not taken (the draft stays so it can be sent again). */
  const sendChat = async (draft: string, target: string): Promise<boolean> => {
    const room = s.room;
    const text = cleanChatText(draft);
    if (!text || !room) return false;
    const { policy } = s.state;
    const toManager = target ? isManagerAttr(room.remoteParticipants.get(target)) : false;
    if (!maySend(policy, 'chat', { manager: manages() }, target ? { manager: toManager } : undefined)) {
      s.fail(s.tr(policy.chat === 'off' ? 'clChatOff' : target ? 'clPrivateOff' : 'clChatHostOnly'));
      return false;
    }
    const sig: Signal = { t: 'chat', text, i: crypto.randomUUID() };
    s.markSeen(sig.i!);
    if (!(await s.send(sig, target ? { to: target, topic: 'chat-private' } : { topic: 'chat' }))) return false;
    s.persistChat(sig, target || undefined);
    s.addLine({ from: s.tr('you'), text, mine: true, to: target ? nameOf(target) : undefined, priv: Boolean(target) });
    return true;
  };

  const attach = async (file: File | undefined, target: string): Promise<void> => {
    if (!file || !s.room) return;
    if (file.size > MAX_FILE_BYTES) {
      s.fail(s.tr('errFileSize'));
      return;
    }
    try {
      const { code, getToken } = s.inputs;
      const up = await api.uploadFile(await getToken(), code, file);
      const sig: Signal = { t: 'file', id: up.id, name: up.name, size: up.size, i: crypto.randomUUID() };
      s.markSeen(sig.i!);
      if (!(await s.send(sig, target ? { to: target, topic: 'chat-private' } : { topic: 'chat' }))) return;
      s.persistChat(sig, target || undefined);
      s.addLine({ from: s.tr('you'), text: '', mine: true, to: target ? nameOf(target) : undefined, priv: Boolean(target), file: up });
    } catch (e) {
      s.fail(t(s.inputs.lang, fileErrorKey(e instanceof ApiError ? e.detail : '')));
    }
  };

  const saveFile = async (f: { id: string; name: string }): Promise<void> => {
    try {
      const { code, getToken } = s.inputs;
      const blob = await api.downloadFile(await getToken(), code, f.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = f.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000); // not a session timer: the URL is freed even if the call ends first
    } catch {
      s.fail(s.tr('errGeneric'));
    }
  };

  const react = async (e: Reaction): Promise<void> => {
    if (!maySend(s.state.policy, 'reaction', { manager: manages() })) {
      s.fail(s.tr('clReactionsOff'));
      return;
    }
    const id = s.room?.localParticipant.identity;
    if (id) s.showReaction(id, e);
    await s.send({ t: 'react', e });
  };

  const lowerHand = (id: string): void => {
    void s.send({ t: 'ctl', op: 'hand-down' }, { to: id });
    s.store.patch({ hands: { ...s.state.hands, [id]: false } });
  };

  /** True when the call succeeded; false with the error shown. A second call with the same key while one is in flight does nothing. */
  const hostCall = async (fn: (token: string) => Promise<unknown>, key?: string): Promise<boolean> => {
    if (key && s.inflight.has(key)) return false;
    if (key) s.inflight.add(key);
    try {
      await fn(await s.inputs.getToken());
      return true;
    } catch {
      s.fail(s.tr('errGeneric'));
      return false;
    } finally {
      if (key) s.inflight.delete(key);
    }
  };

  return { toggleHand, toggle, toggleShare, startShare, readNoise, toggleNoise, sendChat, attach, saveFile, react, lowerHand, hostCall, nameOf };
}

export type CallActions = ReturnType<typeof createActions>;
