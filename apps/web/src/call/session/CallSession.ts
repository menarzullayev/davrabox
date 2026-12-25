import { DisconnectReason, Room, RoomEvent, Track, VideoPresets, type Encryption_Type, type Participant, type RemoteParticipant } from 'livekit-client';
import { api, type JoinRequest } from '../../api';
import { fmt } from '../announcer';
import { t, type Key, type Lang } from '../../i18n';
import { encode, parseRoomSpotlight, type Reaction, type Signal } from '../../signals';
import { mediaErrorText } from '../../platform/capacitor';
import { startCallService, stopCallService } from '../../platform/call-service';
import { pauseCameraInBackground } from '../background-camera';
import { restoreSpeaker } from '../callProps';
import { chime } from '../chime';
import { idealDevice } from '../device-choice';
import { leaveNotice } from '../disconnect';
import { relayFor } from '../../e2ee/relay-client';
import { loadGroupKeys, storeGroupKeys, type GroupKey } from '../../e2ee/group-keys';
import { chatLines, fromStored, latestState, readHistory, saveHistory, sealState, toStored, type HistoryAccess, type Sealer } from '../history';
import { patientReconnect, pixelDensity, publishDefaults } from '../media-options';
import { OPEN_POLICY, parseLivePerms, parseRoomLocked, parseRoomPolicy, startMedia, type LivePerms, type RoomPolicy } from '../policy';
import type { ChatLineView, Quality, Role } from '../types';
import { receive, type Inbound } from './inbound';
import { LiveRegistry, qualityOf } from './live';
import { createStore, type Store } from './store';

type E2eeModule = typeof import('../../e2ee/provider');

/** The parts of the call screen's props the session reads when something happens. Read at that moment, never captured. */
export interface SessionInputs {
  lang: Lang;
  guest: boolean;
  isHost: boolean;
  code: string;
  meetingId: string;
  getToken: () => Promise<string>;
  guestToken?: string;
  initialMedia?: { mic: boolean; cam: boolean };
  /** Whether the meeting was locked when this person joined (the host side is told; later changes come from the room metadata). */
  locked?: boolean;
  /** Whether the meeting is encrypted and the key held by this tab (the history is sealed with it). */
  e2eeMeeting: boolean;
  e2eeKey: string | null;
  /** The browsers exchange the keys themselves (no key in the link). */
  e2eeAuto?: boolean;
  onLeave(info?: { notice?: Key | null }): void;
}

/** What identifies one connection: a new token, key or retry is a new session with its own, fresh state. */
export interface SessionConfig {
  /** Which attempt this is (retries and discarded sessions count up): two sessions of one token are told apart by it. */
  attempt: string;
  url: string;
  token: string;
  /** Null for a meeting that is not encrypted. An encrypted one is joined only with the loaded code and a key, or `auto`. */
  e2ee: { key: string | null; auto?: boolean; mod: E2eeModule | null } | null;
}

export interface CallState {
  room: Room | null;
  connected: boolean;
  connectFailed: boolean;
  reconnecting: boolean;
  audioBlocked: boolean;
  quality: Quality;
  /** The roster, this person first. A new array when somebody joins, leaves, is renamed or has their attributes changed. */
  participants: Participant[];
  sharerId: string | null;
  speakerId: string | null;
  spotlightId: string | null;
  policy: RoomPolicy;
  livePerm: LivePerms;
  locked: boolean;
  /** What this person may publish now (their LiveKit grant). */
  myPub: { mic: boolean; screen: boolean };
  mic: boolean;
  cam: boolean;
  sharing: boolean;
  shareSurface: string | null;
  noiseOn: boolean | null;
  role: Role;
  requests: JoinRequest[];
  hands: Record<string, boolean>;
  myHand: boolean;
  reactions: Record<string, Reaction>;
  lines: ChatLineView[];
  unread: number;
  askUnmute: boolean;
  e2eeOn: boolean;
  /** The security code everyone compares (E2EE stage 2), or null while someone is not yet announced. */
  e2eeCode: string | null;
  /** Grows when a history key arrives (automatic meetings). */
  e2eeGroup: number;
  e2eeUnsupported: boolean;
  error: string | null;
  /** The error needs the person's action (a wrong key): it stays until closed. */
  errorPersistent: boolean;
  notice: string | null;
}

const MAX_LINES = 200;
const REACTION_MS = 3500;
const LATE_HAND_MS = 800;
/** How often a manager's client asks for the waiting list (it has no push); paused while the tab is hidden. */
export const REQUESTS_POLL_MS = 10_000;

/** Desktop browsers send the camera in Full HD; phones (coarse pointer) stay at 720p to keep them cool and the battery up. */
const cameraHd = (): boolean => typeof matchMedia === 'function' && !matchMedia('(pointer: coarse)').matches;

/** LiveKit grant -> what may be switched on (an empty list means every source; 2 = microphone, 3 = screen share). */
const pubOf = (perm?: { canPublishSources?: unknown[] }) => {
  const src = (perm?.canPublishSources ?? []) as number[];
  return { mic: src.length === 0 || src.includes(2), screen: src.length === 0 || src.includes(3) };
};

/** The meeting role a participant's server-written `role` attribute names (anything else, a guest included, is a plain member). */
export const roleOfAttr = (v: string | undefined): Role => (v === 'host' || v === 'cohost' ? v : 'member');

/**
 * Everything about one connection to a meeting that is not drawing: the room and its events, the roster, the signals from the
 * data channel, chat and its history, the role, the waiting list and every timer. It keeps its state in a small store that React
 * reads in slices, and `dispose()` takes all of it down. A new token, key or retry is a new session: nothing of the old
 * connection (participants, hands, chat, the connected flag) survives into it.
 */
export class CallSession {
  readonly store: Store<CallState>;
  /** Per-participant live state (speaking, mute, camera, quality): a tile follows only its own person. */
  readonly live: LiveRegistry;
  /** Where the lead manager's saved polls/Q&A and whiteboard go when the history is read back (set by the call screen's hooks). */
  readonly restore: { act?: (text: string) => void; board?: (text: string) => void } = {};
  /** Actions in flight, by key: a second click while the first is on its way does nothing ('mic' and 'cam': a mute seen then is this person's own). */
  readonly inflight = new Set<string>();
  /** Own microphone or camera whose device went away (unplugged, permission withdrawn) and was not reopened: the mute that follows is not the host's. */
  private readonly lost = new Set<Track.Source>();
  /** Whether the chat panel is open (messages that arrive then are not unread). */
  chatOpen = false;
  room: Room | null = null;

  private disposed = false;
  private started = false;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly seenMsg = new Set<string>();
  private lineId = 0;
  private group: GroupKey[] = [];
  private actRestored = false;
  private boardRestored = false;
  private e2eeDispose: (() => void) | null = null;
  private readonly bgCamera = new Map<object, () => void>();
  private readonly fileBlobs = new Map<string, Promise<Blob>>();
  private lastRequests: JoinRequest[] = [];
  private readonly decidedHere = new Set<string>();
  private pollTimer: ReturnType<typeof setTimeout> | undefined;
  private polling = false;
  private roleSeen = false;
  /** The message about the key exchange that is on the screen, so that it goes away when the exchange works again. */
  private keyTrouble: string | null = null;
  private readonly onVisible = () => {
    if (document.visibilityState === 'visible' && this.polling) void this.pollRequests();
  };

  constructor(
    readonly cfg: SessionConfig,
    private readonly read: () => SessionInputs,
  ) {
    const i = read();
    this.live = new LiveRegistry(() => this.refreshSharer());
    this.store = createStore<CallState>({
      room: null,
      connected: false,
      connectFailed: false,
      reconnecting: false,
      audioBlocked: false,
      quality: 'unknown',
      participants: [],
      sharerId: null,
      speakerId: null,
      spotlightId: null,
      policy: OPEN_POLICY,
      livePerm: {},
      locked: i.locked ?? false,
      myPub: { mic: true, screen: true },
      mic: i.initialMedia?.mic ?? true,
      cam: i.initialMedia?.cam ?? true,
      sharing: false,
      shareSurface: null,
      noiseOn: null,
      role: i.isHost ? 'host' : 'member',
      requests: [],
      hands: {},
      myHand: false,
      reactions: {},
      lines: [],
      unread: 0,
      askUnmute: false,
      e2eeOn: false,
      e2eeCode: null,
      e2eeGroup: 0,
      e2eeUnsupported: false,
      error: null,
      errorPersistent: false,
      notice: null,
    });
  }

  get isDisposed(): boolean {
    return this.disposed;
  }
  get inputs(): SessionInputs {
    return this.read();
  }
  get state(): CallState {
    return this.store.get();
  }
  tr(key: Key): string {
    return t(this.inputs.lang, key);
  }
  /** Messages and errors for the call screen. */
  say(notice: string | null): void {
    this.store.patch({ notice });
  }
  fail(error: string | null, persistent = false): void {
    this.store.patch({ error, errorPersistent: error !== null && persistent });
  }
  /** Runs `fn` later; every timer is cleared by `dispose()`. */
  after(ms: number, fn: () => void): void {
    const id = setTimeout(() => {
      this.timers.delete(id);
      if (!this.disposed) fn();
    }, ms);
    this.timers.add(id);
  }
  /** Everything history and sealing need, as the session sees it now. */
  get historyAccess(): HistoryAccess {
    const i = this.inputs;
    return { code: i.code, getToken: i.getToken, ...(i.guest && i.guestToken ? { guestToken: i.guestToken } : {}) };
  }
  get sealer(): Sealer {
    const s = this;
    const i = this.inputs;
    // Read when used, not when taken: in an automatic meeting the history key can arrive a moment after the call began.
    return {
      get me() { return s.room?.localParticipant.identity ?? ''; },
      e2ee: i.e2eeMeeting,
      get key() { return s.isAuto ? (s.group[0]?.k ?? null) : i.e2eeKey; },
      get older() { return s.isAuto ? s.group.slice(1).map((g) => g.k) : []; },
      meetingId: i.meetingId,
    };
  }

  /** Automatically encrypted: no key in the link. A key held by this tab always wins (the tab, not the server, decides). */
  private get isAuto(): boolean {
    return !!this.cfg.e2ee?.auto && !this.cfg.e2ee.key;
  }

  private onGroup(ring: GroupKey[]): void {
    if (this.disposed) return;
    this.group = ring;
    storeGroupKeys(this.inputs.code, ring);
    this.store.patch({ e2eeGroup: this.state.e2eeGroup + 1 });
    if (this.room && this.state.connected) this.restoreHistory(this.room); // what could not be opened before
  }

  /** Builds the room and connects. Does nothing for an encrypted meeting that has no key or no encryption code yet (the gate is shown). */
  start(): void {
    if (this.started || this.disposed) return;
    const { e2ee: cfgE2ee } = this.cfg;
    if (cfgE2ee && ((!cfgE2ee.key && !cfgE2ee.auto) || !cfgE2ee.mod)) return;
    this.started = true;
    const hd = cameraHd();
    let e2ee: ReturnType<E2eeModule['createE2eeRoomOptions']> | null = null;
    let room: Room;
    try {
      e2ee = cfgE2ee?.mod ? cfgE2ee.mod.createE2eeRoomOptions(cfgE2ee.key) : null;
      room = new Room({
        adaptiveStream: { pixelDensity: pixelDensity() },
        dynacast: true,
        reconnectPolicy: patientReconnect(),
        // Browser audio DSP is on by default; the toggle in the More panel restarts the microphone with the chosen setting.
        audioCaptureDefaults: { noiseSuppression: true, echoCancellation: true, autoGainControl: true, ...idealDevice('audioinput') },
        // A sharper camera (owner request 2026-12-09): Full HD where the camera offers it (720p on phones, which run hot),
        // sent at up to 3 Mbit/s; the 360p and 720p layers keep small tiles and weak links smooth.
        videoCaptureDefaults: { resolution: (hd ? VideoPresets.h1080 : VideoPresets.h720).resolution, ...idealDevice('videoinput') },
        // Shared screens get a higher bitrate for sharp text; microphone and camera tuning is explained in call/media-options.
        publishDefaults: { ...publishDefaults(hd), videoSimulcastLayers: hd ? [VideoPresets.h360, VideoPresets.h720] : [VideoPresets.h180, VideoPresets.h360] },
        ...(e2ee?.options ?? {}),
      });
    } catch {
      // The browser cannot encrypt media (Room refuses to be built): say so, do not fall back to an unencrypted call.
      e2ee?.dispose();
      this.store.patch({ e2eeUnsupported: true });
      return;
    }
    this.room = room;
    this.e2eeDispose = e2ee ? () => e2ee.dispose() : null;
    this.store.patch({ room });
    this.wire(room, !!e2ee);
    void this.connect(room, e2ee);
    document.addEventListener('visibilitychange', this.onVisible);
  }

  /**
   * A chat file's bytes, fetched once per call: a picture scrolled out of the chat and back (or a reopened panel) is not
   * downloaded again. A failed fetch is forgotten, so the next mount tries again. Dropped with the session.
   */
  fileBlob(id: string, load: () => Promise<Blob>): Promise<Blob> {
    const had = this.fileBlobs.get(id);
    if (had) return had;
    const p = load();
    if (this.disposed) return p;
    this.fileBlobs.set(id, p);
    p.catch(() => this.fileBlobs.get(id) === p && this.fileBlobs.delete(id));
    return p;
  }

  /** Takes the connection down and cancels everything still pending. Safe to call twice. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.fileBlobs.clear();
    this.timers.forEach(clearTimeout);
    this.timers.clear();
    clearTimeout(this.pollTimer);
    document.removeEventListener('visibilitychange', this.onVisible);
    this.live.dispose();
    const room = this.room;
    if (!room) return;
    stopCallService();
    this.bgCamera.forEach((stop) => stop());
    this.bgCamera.clear();
    void room.disconnect().finally(() => this.e2eeDispose?.());
  }

  // ---------------------------------------------------------------- room events

  private wire(room: Room, encrypted: boolean): void {
    const on = <A extends unknown[]>(fn: (...a: A) => void) => (...a: A): void => {
      if (!this.disposed) fn(...a);
    };
    // Decryption failures are normal for a moment after someone joins or leaves (their newest key is on its way); the key
    // exchange fetches on them. A wrong link shows up as an announcement made with another key (onWrongKey below).
    if (encrypted) {
      room
        .on(RoomEvent.ParticipantEncryptionStatusChanged, on((enabled: boolean, p?: Participant) => {
          if (p?.isLocal) this.store.patch({ e2eeOn: enabled });
        }));
    }
    room
      .on(RoomEvent.ParticipantConnected, on((p: RemoteParticipant) => {
        this.sync();
        if (this.state.policy.joinLeaveSound) chime(true);
        // Raised hands live only in each browser's memory: whoever joins later is told about ours (decision 50), after a moment so their listener exists.
        if (this.state.myHand) this.after(LATE_HAND_MS, () => void room.localParticipant.publishData(encode({ t: 'hand', up: true }), { reliable: true, destinationIdentities: [p.identity] }).catch(() => undefined));
      }))
      .on(RoomEvent.ParticipantDisconnected, on((p: RemoteParticipant) => {
        this.sync();
        const { [p.identity]: _gone, ...rest } = this.state.hands;
        this.store.patch({ hands: rest });
        if (this.state.policy.joinLeaveSound) chime(false);
      }))
      .on(RoomEvent.ParticipantNameChanged, on(() => this.sync()))
      .on(RoomEvent.ParticipantAttributesChanged, on((changed: Record<string, string>, p: Participant) => {
        this.sync();
        if (p === room.localParticipant && 'role' in changed) this.applyRole(roleOfAttr(changed['role']), true);
      }))
      .on(RoomEvent.DataReceived, on((payload: Uint8Array, participant?: RemoteParticipant, _kind?: unknown, topic?: string, encryptionType?: Encryption_Type) => {
        const m = receive(room, payload, participant, topic, encryptionType, { policy: this.state.policy, meManager: this.state.role !== 'member' });
        if (m) this.apply(m);
      }))
      .on(RoomEvent.LocalTrackPublished, on((pub) => {
        if (pub.source === Track.Source.Camera && pub.track) this.bgCamera.set(pub.track, pauseCameraInBackground(pub.track));
        if (pub.source === Track.Source.ScreenShare) this.store.patch({ sharing: true });
        // A phone takes the camera away in the background by itself (background-camera.ts): that is not a lost device.
        else pub.track?.on('ended', () => void (document.visibilityState === 'visible' && this.lost.add(pub.source))).on('restarted', () => void this.lost.delete(pub.source));
      }))
      .on(RoomEvent.LocalTrackUnpublished, on((pub) => {
        if (pub.track) {
          this.bgCamera.get(pub.track)?.();
          this.bgCamera.delete(pub.track);
        }
        // Also when sharing ends outside the app (the browser's own "Stop sharing" bar, a closed window).
        if (pub.source === Track.Source.ScreenShare) this.store.patch({ sharing: false });
      }))
      .on(RoomEvent.RoomMetadataChanged, on((metadata: string) => this.applyMetadata(metadata)))
      .on(RoomEvent.ParticipantPermissionsChanged, on((prev, p) => {
        if (p !== room.localParticipant) return;
        const before = pubOf(prev);
        const now = pubOf(p.permissions);
        this.store.patch({ myPub: now });
        if (this.state.role !== 'member') return;
        if (!before.mic && now.mic) this.say(this.tr('nCanTalk'));
        else if (before.mic && !now.mic) this.say(this.tr('nNoTalk'));
        else if (!before.screen && now.screen) this.say(this.tr('nCanShare'));
      }))
      // The host side muted this person (or stopped their share): the buttons follow and the person is told why.
      .on(RoomEvent.TrackMuted, on((pub, p) => {
        if (p !== room.localParticipant) return;
        const lost = this.lost.delete(pub.source);
        if (pub.source === Track.Source.Microphone) {
          if (this.inflight.has('mic')) return;
          this.store.patch({ mic: false });
          this.say(this.tr(lost ? 'nMicLost' : 'nMutedByHost'));
        } else if (pub.source === Track.Source.Camera) {
          if (this.inflight.has('cam') || (!lost && document.visibilityState !== 'visible')) return;
          this.store.patch({ cam: false });
          this.say(this.tr(lost ? 'nCamLost' : 'nCamOffByHost'));
        } else if (pub.source === Track.Source.ScreenShare) {
          void room.localParticipant.setScreenShareEnabled(false).catch(() => undefined);
          this.say(this.tr('nShareStopped'));
        }
      }))
      .on(RoomEvent.ActiveSpeakersChanged, on((speakers: Participant[]) => {
        // Keep the last person who spoke featured instead of flipping back when everyone is silent.
        // Never yourself: the centre stage is for the others (you are always on your own screen).
        const other = speakers.find((s) => !s.isLocal);
        if (other) this.store.patch({ speakerId: other.identity });
      }))
      .on(RoomEvent.ConnectionQualityChanged, on((q, p) => {
        if (p.isLocal) this.store.patch({ quality: qualityOf(q) });
      }))
      .on(RoomEvent.Reconnecting, on(() => this.store.patch({ reconnecting: true })))
      .on(RoomEvent.Reconnected, on(() => this.store.patch({ reconnecting: false })))
      .on(RoomEvent.AudioPlaybackStatusChanged, on(() => this.store.patch({ audioBlocked: !room.canPlaybackAudio })))
      .on(RoomEvent.Disconnected, on((reason?: DisconnectReason) => this.inputs.onLeave({ notice: leaveNotice(reason, room.metadata) })));
  }

  private async connect(room: Room, e2ee: ReturnType<E2eeModule['createE2eeRoomOptions']> | null): Promise<void> {
    const { url, token } = this.cfg;
    try {
      // "Firewall mode": all media goes through the TURN relay (for networks that block direct UDP).
      let relay = false;
      try {
        relay = localStorage.getItem('relayMode') === '1';
      } catch {
        /* storage unavailable */
      }
      if (e2ee) {
        // Setting up encryption (starting its worker, importing the key) takes a moment before connecting: meanwhile the
        // media server's address is resolved and its TLS session opened, so the connection that follows starts warm.
        void room.prepareConnection(url, token).catch(() => undefined);
        // Order matters: the key is in the provider and encryption is on BEFORE connecting and before any track is
        // published, so no frame leaves this browser unencrypted. A failure here throws and nothing connects.
        const identity = this.cfg.e2ee?.mod?.tokenIdentity(token);
        if (!identity) throw new Error('media token without identity');
        let wrongShown = false;
        if (this.isAuto) {
          this.group = loadGroupKeys(this.inputs.code);
        }
        await e2ee.installKey({
          identity,
          meetingId: this.inputs.meetingId,
          relay: relayFor(this.historyAccess),
          onCode: (code) => !this.disposed && this.store.patch({ e2eeCode: code }),
          onWrongKey: () => {
            if (this.disposed || wrongShown) return;
            wrongShown = true;
            this.fail(this.tr('e2eeWrongKey'), true);
          },
          onTrouble: (why) => {
            if (this.disposed) return;
            const text = why ? this.tr(why === 'signed-out' ? 'e2eeSignedOut' : 'e2eeKeyTrouble') : null;
            if (text) this.fail(text, true);
            else if (this.keyTrouble && this.state.error === this.keyTrouble) this.fail(null);
            this.keyTrouble = text;
          },
          ...(this.isAuto ? { group: { initial: this.group, onChange: (ring: GroupKey[]) => this.onGroup(ring) } } : {}),
        });
        await room.setE2EEEnabled(true);
      }
      await room.connect(url, token, relay ? { rtcConfig: { iceTransportPolicy: 'relay' } } : undefined);
      if (this.disposed) return;
      e2ee?.attach(room);
      this.store.patch({ connected: true });
      if (!this.isAuto || this.group.length > 0) this.restoreHistory(room); // else once the others handed over the history key
      this.applyMetadata(room.metadata);
      this.store.patch({ myPub: pubOf(room.localParticipant.permissions) });
      this.sync();
      // The role the server wrote into the token; from here on it follows the attribute (no polling).
      this.applyRole(roleOfAttr(room.localParticipant.attributes?.['role'] ?? (this.inputs.isHost ? 'host' : undefined)), false);
      // Start state from the host's settings (mute on entry, video off); the server mutes the same at its first sight.
      const i = this.inputs;
      const start = startMedia(this.state.policy, { mic: i.initialMedia?.mic ?? true, cam: i.initialMedia?.cam ?? true }, { host: i.isHost, manager: i.isHost });
      if (!pubOf(room.localParticipant.permissions).mic) start.mic = false; // the host side closed the microphones
      this.store.patch({ mic: start.mic, cam: start.cam });
      // Microphone and camera start separately: a refused or busy camera must not also silence a working microphone.
      // They start at the same time, so the camera (often the slower device to open) does not wait for the microphone
      // to be published first; the permission was already given in the pre-join screen, so no second prompt appears.
      await Promise.all([
        (async () => {
          try {
            await room.localParticipant.setMicrophoneEnabled(start.mic);
            const v = room.localParticipant.getTrackPublication(Track.Source.Microphone)?.audioTrack?.mediaStreamTrack.getSettings().noiseSuppression;
            this.store.patch({ noiseOn: typeof v === 'boolean' ? v : null });
          } catch (e) {
            this.fail(mediaErrorText(this.inputs.lang, undefined, e));
            this.store.patch({ mic: false });
          }
        })(),
        (async () => {
          try {
            await room.localParticipant.setCameraEnabled(start.cam);
          } catch (e) {
            this.fail(mediaErrorText(this.inputs.lang, undefined, e));
            this.store.patch({ cam: false });
          }
        })(),
      ]);
      if (this.disposed) return;
      void restoreSpeaker(room);
      this.sync();
      startCallService(); // Android app: microphone and camera keep working with the screen off (decision 123)
    } catch {
      // An aborted attempt of a discarded room (React StrictMode remount) is not an error for the user.
      if (!this.disposed) this.store.patch({ connectFailed: true });
    }
  }

  private sync(): void {
    const room = this.room;
    if (!room) return;
    const list = [room.localParticipant, ...Array.from(room.remoteParticipants.values())];
    this.live.sync(list);
    this.store.patch({ participants: list });
    this.refreshSharer();
  }

  private refreshSharer(): void {
    const sharer = this.state.participants.find((p) => p.getTrackPublication(Track.Source.ScreenShare)?.track);
    this.store.patch({ sharerId: sharer?.identity ?? null });
  }

  private applyMetadata(metadata: string | undefined): void {
    const lk = parseRoomLocked(metadata);
    this.store.patch({ spotlightId: parseRoomSpotlight(metadata), policy: parseRoomPolicy(metadata), livePerm: parseLivePerms(metadata), ...(lk !== null ? { locked: lk } : {}) });
  }

  // ---------------------------------------------------------------- role and waiting list

  /** The role comes from the participant's server-written attribute; a promotion after joining is said once (Zoom: "You are now a co-host"). */
  private applyRole(next: Role, announce: boolean): void {
    const cur = this.state.role;
    if (announce && this.roleSeen && next !== cur && cur !== 'host' && next !== 'host') this.say(this.tr(next === 'cohost' ? 'nNowCohost' : 'nNoLongerCohost'));
    this.roleSeen = true;
    this.store.patch({ role: next });
    this.syncPolling(next !== 'member' && !this.inputs.guest);
  }

  /** Managers ask for the waiting list at a relaxed pace (it has no push); everybody else does not ask at all. */
  private syncPolling(want: boolean): void {
    if (want === this.polling) return;
    this.polling = want;
    clearTimeout(this.pollTimer);
    if (!want) {
      this.lastRequests = [];
      this.store.patch({ requests: [] });
      return;
    }
    void this.pollRequests().then(() => this.schedulePoll());
  }

  private schedulePoll(): void {
    clearTimeout(this.pollTimer);
    if (this.disposed || !this.polling) return;
    this.pollTimer = setTimeout(async () => {
      if (document.visibilityState !== 'hidden') await this.pollRequests();
      this.schedulePoll();
    }, REQUESTS_POLL_MS);
  }

  /** Fetches the waiting list now (also after this person answered a request). */
  async pollRequests(): Promise<void> {
    try {
      const { code, getToken, lang } = this.inputs;
      const list = await api.listRequests(await getToken(), code);
      if (this.disposed || !this.polling) return;
      // A request that vanishes without an answer from here (the person cancelled, or another co-host decided) is said once.
      const gone = this.lastRequests.filter((r) => !list.some((x) => x.id === r.id) && !this.decidedHere.has(r.id));
      if (gone.length === 1) this.say(fmt(t(lang, 'nLeftWaiting'), { name: gone[0]!.display_name }));
      else if (gone.length > 1) this.say(fmt(t(lang, 'nLeftWaitingMany'), { n: gone.length }));
      this.lastRequests = list;
      this.store.patch({ requests: list });
    } catch {
      /* transient: try again on the next tick */
    }
  }

  /** The host side answered a request from this screen. */
  decided(id: string): void {
    this.decidedHere.add(id);
  }
  dropRequest(id: string): void {
    this.store.patch({ requests: this.state.requests.filter((y) => y.id !== id) });
  }

  // ---------------------------------------------------------------- signals, chat, hands, reactions

  private apply(m: Inbound): void {
    const s = this.state;
    if (m.kind === 'ctl') {
      if (m.op === 'unmute') this.store.patch({ askUnmute: true });
      else if (s.myHand) {
        this.store.patch({ myHand: false });
        void this.room?.localParticipant.publishData(encode({ t: 'hand', up: false }), { reliable: true }).catch(() => undefined);
        this.say(this.tr('nHandLowered'));
      }
      return;
    }
    if (m.kind === 'hand') {
      this.store.patch({ hands: { ...s.hands, [m.id]: m.up } });
      return;
    }
    if (m.kind === 'react') {
      this.showReaction(m.id, m.e);
      return;
    }
    if (m.msgId) {
      if (this.seenMsg.has(m.msgId)) return; // already shown (from the history)
      this.seenMsg.add(m.msgId);
    }
    const base = { id: ++this.lineId, from: m.from, mine: false, priv: m.priv };
    this.addLine(m.kind === 'chat' ? { ...base, text: m.text } : { ...base, text: '', file: m.file });
    if (!this.chatOpen) this.store.patch({ unread: this.state.unread + 1 });
  }

  addLine(line: Omit<ChatLineView, 'id'> & { id?: number }): void {
    this.store.patch({ lines: [...this.state.lines.slice(-(MAX_LINES - 1)), { ...line, id: line.id ?? ++this.lineId }] });
  }
  nextLineId(): number {
    return ++this.lineId;
  }
  /** Remembers a message id of ours so its echo from the history is not shown twice. */
  markSeen(id: string): void {
    this.seenMsg.add(id);
  }
  clearUnread(): void {
    this.store.patch({ unread: 0 });
  }

  /** A reaction shows for a few seconds on its tile; the timer is cleared with the session. */
  showReaction(id: string, e: Reaction): void {
    this.store.patch({ reactions: { ...this.state.reactions, [id]: e } });
    this.after(REACTION_MS, () => {
      const r = this.state.reactions;
      if (r[id] === e) this.store.patch({ reactions: Object.fromEntries(Object.entries(r).filter(([k]) => k !== id)) });
    });
  }

  /** True once the room took the message; false (with the error shown) when it did not. */
  async send(s: Signal, opts?: { to?: string; topic?: string }): Promise<boolean> {
    const room = this.room;
    if (!room) return false;
    try {
      await room.localParticipant.publishData(encode(s), { reliable: true, topic: opts?.topic, destinationIdentities: opts?.to ? [opts.to] : undefined });
      return true;
    } catch {
      this.fail(this.tr('errGeneric'));
      return false;
    }
  }

  /** The chat of the last 24 hours (a reload or a late join), oldest first, before anything newer; also the saved polls and whiteboard. */
  private restoreHistory(room: Room): void {
    const myId = room.localParticipant.identity;
    const sealer = this.sealer;
    readHistory(this.historyAccess)
      .then(async (items) => ({ entries: await fromStored(sealer, items), act: await latestState(sealer, items, 'activity'), board: await latestState(sealer, items, 'board') }))
      .then(({ entries, act, board }) => {
        if (this.disposed) return;
        // Once each: a second read (another history key arrived) must not take back what happened since.
        if (act && !this.actRestored) this.restore.act?.(act);
        if (board && !this.boardRestored) this.restore.board?.(board);
        this.actRestored ||= !!act;
        this.boardRestored ||= !!board;
        const lines = chatLines(entries, { me: myId, nameOf: (id) => room.remoteParticipants.get(id)?.name || '', youLabel: this.tr('you'), nextId: () => ++this.lineId, seen: this.seenMsg });
        if (lines.length) this.store.patch({ lines: [...lines, ...this.state.lines].slice(-(MAX_LINES - 1)) });
      })
      .catch(() => undefined);
  }

  /** Stores a chat line or file for the history (the live message already went out: a lost copy only means it is not restored). */
  persistChat(s: Signal, to?: string): void {
    const sealer = this.sealer;
    void toStored(sealer, s, to)
      .then((input) => (input ? saveHistory(this.historyAccess, input) : undefined))
      .catch(() => undefined);
  }

  /** The lead manager's snapshots of polls/Q&A and of the whiteboard (decision 77); ballots are never part of them. */
  persistState = (kind: 'activity' | 'board') => (text: string): void => {
    const sealer = this.sealer;
    void sealState(sealer, kind, text)
      .then((input) => (input ? saveHistory(this.historyAccess, input) : undefined))
      .catch(() => undefined);
  };
}

