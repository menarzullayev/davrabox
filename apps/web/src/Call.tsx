import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { OPEN_POLICY, accepts, effectivePerms, mayPublish, mayRecordLocally, maySend, parseLivePerms, parseRoomLocked, parseRoomPolicy, startMedia, type LivePerms, type RoomPolicy } from './call/policy';
import { ShareDialog, displayMediaOptions, type ShareChoice } from './call/ShareDialog';
import { chime } from './call/chime';
import { chatLines, fromStored, latestState, readHistory, saveHistory, sealState, toStored } from './call/history';
import { FRESH } from './data/freshness';
import { loadActiveCall, patchActiveCall, type ActiveCall } from './session/activeCall';
import { copyJoinLink, fullJoinLink } from './home/copyLink';
import { formatCode } from './home/logic';
import { fileErrorKey } from './call/fileErrors';
import { leaveNotice } from './call/disconnect';
import { ConnectionQuality, DisconnectReason, Room, RoomEvent, Track, VideoPresets, type Encryption_Type, type LocalVideoTrack, type Participant, type RemoteParticipant } from 'livekit-client';
import { t, type Key, type Lang } from './i18n';
import { ApiError, api, type GuestMode, type JoinedResult } from './api';
import { MAX_FILE_BYTES, cleanChatText, decode, encode, parseRoomSpotlight, type Reaction, type Signal } from './signals';
import { applyCameraFx, cameraFxSupport, type BgMode } from './call/effects/camera-fx';
import { addCustom, builtInUrl, listCustom, loadFx, removeCustom, saveFx, type BgChoice, type BuiltInBackground, type CamFx } from './call/effects/backgrounds';
import { BackgroundPicker, pickImageFile } from './call/effects/BackgroundPicker';
import { PipWindow, openDocumentPip, pipKind, toggleVideoPip } from './call/Pip';
import { pickFeatured } from './call/layout';
import { fmt } from './call/announcer';
import { useActivity, type ActivityEvent } from './call/activity/useActivity';
import { PollsPanel, QaPanel } from './call/activity/ActivityPanels';
import { isManagerRole, pollsCsv, qaCsv, visibleQuestions } from './call/activity/protocol';
import { useBoard } from './call/board/useBoard';
import { BoardPanel } from './call/board/BoardPanel';
import { fileBase, saveBlob, stamp } from './call/download';
import { CallView } from './call/CallView';
import { Alert, Button, Dialog } from './ui';
import { RenameDialog } from './call/RenameDialog';
import { useTalkingWhileMuted } from './call/mutedTalk';
import { LiveMedia } from './call/LiveMedia';
import { loadLayout, saveLayout } from './call/prefs';
import type { LayoutMode } from './call/layout';
import { E2eeGate } from './e2ee/E2eeGate';
import { isPlaintextInE2ee } from './e2ee/inbound';
import { loadStoredKey, storeKey } from './e2ee/keys';
import type { ChatLineView, ManageActions, PanelId, ParticipantView, Quality } from './call/types';
import { useLocalRecording, type LocalRecError } from './call/local-recording/useLocalRecording';
import { RecorderPanel, StartRecordingDialog } from './call/local-recording/RecorderPanel';
import { isLive } from './call/local-recording/pure';
import { mediaErrorText } from './platform/capacitor';
import { startCallService, stopCallService } from './platform/call-service';
import { pauseCameraInBackground } from './call/background-camera';
import { publishDefaults, SCREEN_AUDIO_PUBLISH } from './call/media-options';
import { useBackLayer } from './platform/back';
import { holdUpdates } from './platform/update-check';

type ChatLine = ChatLineView;

const QUALITY: Record<string, Quality> = {
  [ConnectionQuality.Excellent]: 'excellent',
  [ConnectionQuality.Good]: 'good',
  [ConnectionQuality.Poor]: 'poor',
  [ConnectionQuality.Lost]: 'lost',
};

/** Desktop browsers send the camera in Full HD; phones (coarse pointer) stay at 720p to keep them cool and the battery up. */
const CAMERA_HD = typeof matchMedia === 'function' && !matchMedia('(pointer: coarse)').matches;
/** Re-renders the call screen when a participant's tracks, mute state or speaking state change. */
function useParticipantEvents(participants: Participant[]): void {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const refresh = () => bump();
    for (const p of participants) {
      p.on('trackSubscribed', refresh).on('trackUnsubscribed', refresh).on('trackMuted', refresh).on('trackUnmuted', refresh)
        .on('localTrackPublished', refresh).on('localTrackUnpublished', refresh).on('isSpeakingChanged', refresh)
        .on('connectionQualityChanged', refresh);
    }
    return () => {
      for (const p of participants) {
        p.off('trackSubscribed', refresh).off('trackUnsubscribed', refresh).off('trackMuted', refresh).off('trackUnmuted', refresh)
          .off('localTrackPublished', refresh).off('localTrackUnpublished', refresh).off('isSpeakingChanged', refresh)
          .off('connectionQualityChanged', refresh);
      }
    };
  }, [participants]);
}

/** The picture URL from a participant's server-set attributes (a random id; anything else is ignored). */
export function avatarOf(attrs: Record<string, string> | undefined): string | null {
  const id = attrs?.['avatar'];
  return id && /^[0-9a-f]{32}$/.test(id) ? `/api/v1/avatars/${id}` : null;
}
const MEMBER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LREC_ERROR: Record<LocalRecError, Key> = { disk: 'lrErrDisk', write: 'lrErrWrite', start: 'lrErrStart', notAllowed: 'lrErrNotAllowed', revoked: 'lrRevoked' };

/** How often a plain member re-checks its role; promotions arrive at once through the participant's `role` attribute. */
const MEMBER_ROLE_CHECK_MS = 30_000;

export function Call({
  join,
  code,
  getToken,
  lang,
  onLeave,
  guest = false,
  initialMedia,
  guestMax = 'off',
}: {
  join: JoinedResult;
  code: string;
  getToken: () => Promise<string>;
  lang: Lang;
  /** `ended` is set when the host closed the meeting for everyone (the room was deleted). */
  /** `notice`: what to tell the person on the next screen when the room closed without them pressing Leave. */
  onLeave: (info?: { notice?: Key | null }) => void;
  /** Joined without an account: no member-only calls (role, requests, files, recording) are made and none of their controls shown. */
  guest?: boolean;
  /** What the person chose on the pre-join screen; absent = microphone and camera on. */
  initialMedia?: { mic: boolean; cam: boolean };
  /** The most the organization allows for guests (host side shows the meeting's guest setting within it). */
  guestMax?: GuestMode;
}) {
  const roomRef = useRef<Room | null>(null);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [connected, setConnected] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  // A failed first connection shows Retry instead of an endless ring; each Retry is a new attempt of the room effect.
  const [connectFailed, setConnectFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [audioBlocked, setAudioBlocked] = useState(false); // the browser may refuse to play sound after a reload until a tap
  const [quality, setQuality] = useState<Quality>('unknown');
  const [mic, setMic] = useState(initialMedia?.mic ?? true);
  const [cam, setCam] = useState(initialMedia?.cam ?? true);
  const [sharing, setSharing] = useState(false);
  const [locked, setLocked] = useState(join.locked ?? false);
  // The host side's live permissions (room metadata) and what this person may publish now (their LiveKit grant).
  const [livePerm, setLivePerm] = useState<LivePerms>({});
  const [myPub, setMyPub] = useState({ mic: true, screen: true });
  const [shareAsk, setShareAsk] = useState<ShareChoice | null>(null);
  const [shareSurface, setShareSurface] = useState<string | null>(null);
  const [askUnmute, setAskUnmute] = useState(false);
  /** Set while this person switches their own microphone or camera: a mute seen then is theirs, not the host's. */
  const selfMuting = useRef(false);
  /** Host actions in flight, by key: a second click while the first is on its way does nothing. */
  const inflight = useRef(new Set<string>());
  const [guestMode, setGuestMode] = useState<GuestMode | undefined>(join.guestMode);
  const [requests, setRequests] = useState<import('./api').JoinRequest[]>([]);
  // The waiting list as last seen, and the requests this tab answered: one that vanishes without an answer from here
  // (the person cancelled, or another co-host decided) is said once, so the host does not wonder where they went.
  const lastRequests = useRef<import('./api').JoinRequest[]>([]);
  const decidedHere = useRef(new Set<string>());
  const [error, setError] = useState<string | null>(null);
  // After a reload the open panel and the pinned tile come back from the marker of this tab (decisions 72, 78).
  const [restored] = useState<ActiveCall | null>(() => {
    const m = loadActiveCall();
    return m && m.stage === 'call' && m.code === code ? m : null;
  });
  const [panel, setPanel] = useState<PanelId>(restored?.panel ?? null);
  const [leaveAsk, setLeaveAsk] = useState(false);
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [draft, setDraft] = useState('');
  const [target, setTarget] = useState(''); // '' = everyone, otherwise a participant identity
  // A private chat whose person left goes back to everyone: nothing is sent to someone who is no longer here.
  useEffect(() => {
    if (target && !participants.some((p) => !p.isLocal && p.identity === target)) setTarget('');
  }, [target, participants]);
  const [unread, setUnread] = useState(0);
  const [hands, setHands] = useState<Record<string, boolean>>({});
  // Job title and department of the other members (owner decision 5): asked once per person, never for guests to see.
  const [cards, setCards] = useState<Record<string, string>>({});
  const askedCards = useRef(new Set<string>());
  useEffect(() => {
    if (guest) return;
    for (const p of participants) {
      const id = p.identity;
      if (!MEMBER_ID.test(id) || askedCards.current.has(id)) continue;
      askedCards.current.add(id);
      void getToken()
        .then((tk) => api.person(tk, id))
        .then((c) => {
          const sub = [c.jobTitle, c.department].filter(Boolean).join(' · ');
          if (sub) setCards((x) => ({ ...x, [id]: sub }));
        })
        .catch(() => undefined);
    }
  });
  const [myHand, setMyHand] = useState(false);
  const myHandRef = useRef(false);
  myHandRef.current = myHand;
  const [noiseOn, setNoiseOn] = useState<boolean | null>(null); // as reported by the live microphone track
  const [role, setRole] = useState<'host' | 'cohost' | 'member'>(join.isHost ? 'host' : 'member');
  const roleRef = useRef(role);
  roleRef.current = role;
  const roleCheckRef = useRef<(() => void) | null>(null);
  const [cohostIds, setCohostIds] = useState<string[]>([]);
  const [removeTarget, setRemoveTarget] = useState<{ id: string; name: string } | null>(null);
  // Camera effects (virtual background, blur, low light): the choice is remembered on this device and re-applied to every new camera track.
  const [fx, setFxState] = useState<CamFx>(loadFx);
  const [bgOpen, setBgOpen] = useState(false);
  const [customs, setCustoms] = useState<Array<{ id: string; url: string }>>([]);
  const [fxSupport] = useState(cameraFxSupport); // probed once (it creates a throw-away WebGL context)
  const [pinnedId, setPinnedId] = useState<string | null>(restored?.pin ?? null);
  const [spotlightId, setSpotlightId] = useState<string | null>(null);
  const [muteAllAsk, setMuteAllAsk] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [pipWin, setPipWin] = useState<Window | null>(null);
  const [videoPip, setVideoPip] = useState(false);
  const [pipSupport] = useState(pipKind);
  const [qaSort, setQaSort] = useState<'top' | 'new'>('top');
  const [layout, setLayoutState] = useState<LayoutMode>(loadLayout);
  const [speakerId, setSpeakerId] = useState<string | null>(null);
  const [reactions, setReactions] = useState<Record<string, Reaction>>({});
  // Recording happens in the recorder's browser (call/local-recording); this is only the "Record this meeting?" question.
  const [recAsk, setRecAsk] = useState(false);
  // End-to-end encryption: the key comes from this tab (link fragment, kept in sessionStorage), never from the server.
  // The tab is the authority (decision 142): holding a key for this code means the call is encrypted, whatever the
  // server's flag says (E2EE cannot be switched off after creation, so a mismatch means the server is wrong or hostile).
  const [e2eeKey, setE2eeKey] = useState<string | null>(() => loadStoredKey(code));
  const e2eeMeeting = join.e2ee === true || e2eeKey !== null;
  const e2eeMismatch = join.e2ee !== true && e2eeKey !== null;
  const [e2eeMod, setE2eeMod] = useState<typeof import('./e2ee/provider') | null>(null);
  const [e2eeOn, setE2eeOn] = useState(false);
  const [e2eeUnsupported, setE2eeUnsupported] = useState(false);
  const lineId = useRef(0);
  // Chat is also kept on the server for 24 hours (decisions 74-76): written as it is sent, read back when this tab connects.
  const seenMsg = useRef(new Set<string>());
  const historyAccess = { code, getToken, ...(guest && join.guestToken ? { guestToken: join.guestToken } : {}) };
  const sealer = { get me() { return room?.localParticipant.identity ?? ''; }, e2ee: e2eeMeeting, key: e2eeKey, meetingId: join.meetingId };
  const restoreRef = useRef<{ act?: (t: string) => void; board?: (t: string) => void }>({});
  /** The lead manager's snapshots of polls/Q&A and of the whiteboard (decision 77); ballots are never part of them. */
  const persistState = (kind: 'activity' | 'board') => (text: string) => {
    void sealState(sealer, kind, text)
      .then((input) => (input ? saveHistory(historyAccess, input) : undefined))
      .catch(() => undefined);
  };
  const persistChat = (s: Signal, to?: string) => {
    // The live message already went out: a lost copy only means it is not restored. Encrypted meetings store ciphertext only.
    void toStored(sealer, s, to)
      .then((input) => (input ? saveHistory(historyAccess, input) : undefined))
      .catch(() => undefined);
  };
  const manages = role !== 'member';
  // The host's "My settings" for this meeting (server-written room metadata); applied to what this client sends and receives.
  const [policy, setPolicy] = useState<RoomPolicy>(OPEN_POLICY);
  const policyRef = useRef(policy);
  policyRef.current = policy;
  const managesRef = useRef(manages);
  managesRef.current = manages;
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameText, setRenameText] = useState('');
  const chatOpenRef = useRef(false);
  chatOpenRef.current = panel === 'chat';
  const setLayout = (m: LayoutMode) => {
    setLayoutState(m);
    saveLayout(m);
  };
  useParticipantEvents(participants);
  // Android Back: the innermost open thing closes first (a menu, then a side panel); with nothing open it asks before leaving.
  // Registered first, so every layer opened later is asked before it.
  const gateOpen = e2eeMeeting && (!e2eeKey || e2eeUnsupported);
  useBackLayer(true, () => (gateOpen ? onLeave() : setLeaveAsk(true)));
  useEffect(() => {
    patchActiveCall({ mic, cam, panel, pin: pinnedId }); // what a reload of this tab brings back
  }, [mic, cam, panel, pinnedId]);
  useBackLayer(panel !== null, () => setPanel(null));
  useEffect(() => holdUpdates(), []); // a new deploy never reloads the page during a call
  useEffect(() => {
    if (e2eeMismatch) setNotice(t(lang, 'e2eeMismatchHint')); // the badge stays red for the whole call
  }, [e2eeMismatch]); // eslint-disable-line react-hooks/exhaustive-deps

  // The E2EE provider (and its worker) is a separate chunk that only E2EE meetings download.
  useEffect(() => {
    if (!e2eeMeeting || !e2eeKey || e2eeMod) return;
    let stop = false;
    import('./e2ee/provider').then((m) => !stop && setE2eeMod(m)).catch(() => !stop && setE2eeUnsupported(true));
    return () => {
      stop = true;
    };
  }, [e2eeMeeting, e2eeKey, e2eeMod]);

  useEffect(() => {
    // An encrypted meeting is never joined without its key (the gate below is shown instead) and never without the
    // encryption code loaded: there is no plaintext fallback.
    if (e2eeMeeting && (!e2eeKey || !e2eeMod)) return;
    // Browser audio DSP is on by default; the toggle below restarts the microphone with the chosen setting.
    let e2ee: ReturnType<NonNullable<typeof e2eeMod>['createE2eeRoomOptions']> | null = null;
    let room: Room;
    const bgCamera = new Map<object, () => void>(); // stop functions of pauseCameraInBackground, per camera track
    try {
      e2ee = e2eeMeeting && e2eeMod && e2eeKey ? e2eeMod.createE2eeRoomOptions(e2eeKey) : null;
      room = new Room({
        adaptiveStream: true,
        dynacast: true,
        audioCaptureDefaults: { noiseSuppression: true, echoCancellation: true, autoGainControl: true },
        // A sharper camera (owner request 2026-12-09): Full HD where the camera offers it (720p on phones, which run hot),
        // sent at up to 2.5 Mbit/s; the 360p and 720p layers keep small tiles and weak links smooth.
        videoCaptureDefaults: { resolution: (CAMERA_HD ? VideoPresets.h1080 : VideoPresets.h720).resolution },
        // Shared screens get a higher bitrate for sharp text; microphone and camera tuning is explained in call/media-options.
        publishDefaults: {
          ...publishDefaults(CAMERA_HD),
          videoSimulcastLayers: CAMERA_HD ? [VideoPresets.h360, VideoPresets.h720] : [VideoPresets.h180, VideoPresets.h360],
        },
        ...(e2ee?.options ?? {}),
      });
    } catch {
      // The browser cannot encrypt media (Room refuses to be built): say so, do not fall back to an unencrypted call.
      e2ee?.dispose();
      setE2eeUnsupported(true);
      return;
    }
    roomRef.current = room;
    let keyErrorShown = false;
    if (e2ee) {
      room
        .on(RoomEvent.EncryptionError, () => {
          if (cancelled || keyErrorShown) return;
          keyErrorShown = true;
          setError(t(lang, 'e2eeWrongKey'));
        })
        .on(RoomEvent.ParticipantEncryptionStatusChanged, (enabled: boolean, p?: Participant) => {
          if (!cancelled && p?.isLocal) setE2eeOn(enabled);
        });
    }
    const sync = () => setParticipants([room.localParticipant, ...Array.from(room.remoteParticipants.values())]);
    // LiveKit grant -> what may be switched on (an empty list means every source; 2 = microphone, 3 = screen share).
    const pubOf = (perm?: { canPublishSources?: unknown[] }) => {
      const src = (perm?.canPublishSources ?? []) as number[];
      return { mic: src.length === 0 || src.includes(2), screen: src.length === 0 || src.includes(3) };
    };
    // Only a disconnect of the room that is still current may leave the call. React StrictMode mounts,
    // unmounts and remounts this effect in development; the discarded room's disconnect must be ignored.
    let cancelled = false;
    const onDisconnected = (reason?: DisconnectReason) => {
      if (!cancelled) onLeave({ notice: leaveNotice(reason) });
    };
    const onGone = (p: RemoteParticipant) => {
      sync();
      setHands((h) => {
        const { [p.identity]: _gone, ...rest } = h;
        return rest;
      });
    };
    // Data-channel signals: the sender comes from the SFU-verified participant, never from the payload.
    const onData = (payload: Uint8Array, participant?: RemoteParticipant, _kind?: unknown, topic?: string, encryptionType?: Encryption_Type) => {
      if (!participant || isPlaintextInE2ee(room, encryptionType)) return;
      const sig: Signal | null = decode(payload);
      if (!sig) return;
      const id = participant.identity;
      // Receiver-side rules of the meeting: what the sender's client sent does not matter, only the server-written policy.
      const from = { manager: ['host', 'cohost'].includes(participant.attributes?.['role'] ?? '') };
      const me = { manager: managesRef.current };
      const pol = policyRef.current;
      const priv = topic === 'chat-private';
      if (sig.t === 'chat' && !accepts(pol, priv ? 'private' : 'chat', from, me)) return;
      if (sig.t === 'file' && !accepts(pol, priv ? 'private' : 'chat', from, me, true)) return;
      if (sig.t === 'ctl') {
        // Only the host side may ask; the role comes from the server-written attribute, never from the message.
        if (!from.manager) return;
        if (sig.op === 'unmute') setAskUnmute(true);
        else if (myHandRef.current) {
          setMyHand(false);
          void room.localParticipant.publishData(encode({ t: 'hand', up: false }), { reliable: true }).catch(() => undefined);
          setNotice(t(lang, 'nHandLowered'));
        }
        return;
      }
      if (sig.t !== 'chat' && sig.t !== 'file' && sig.t !== 'hand' && !accepts(pol, 'reaction', from, me)) return;
      if ((sig.t === 'chat' || sig.t === 'file') && sig.i) {
        if (seenMsg.current.has(sig.i)) return; // already shown (from the history)
        seenMsg.current.add(sig.i);
      }
      if (sig.t === 'chat') {
        const line: ChatLine = { id: ++lineId.current, from: participant.name || id, text: sig.text, mine: false, priv: topic === 'chat-private' };
        setLines((l) => [...l.slice(-199), line]);
        if (!chatOpenRef.current) setUnread((n) => n + 1);
      } else if (sig.t === 'file') {
        const line: ChatLine = { id: ++lineId.current, from: participant.name || id, text: '', mine: false, priv: topic === 'chat-private', file: { id: sig.id, name: sig.name, size: sig.size } };
        setLines((l) => [...l.slice(-199), line]);
        if (!chatOpenRef.current) setUnread((n) => n + 1);
      } else if (sig.t === 'hand') {
        setHands((h) => ({ ...h, [id]: sig.up }));
      } else {
        setReactions((r) => ({ ...r, [id]: sig.e }));
        setTimeout(() => setReactions((r) => (r[id] === sig.e ? Object.fromEntries(Object.entries(r).filter(([k]) => k !== id)) : r)), 3500);
      }
    };
    room
      .on(RoomEvent.ParticipantConnected, (p: RemoteParticipant) => {
        sync();
        if (policyRef.current.joinLeaveSound) chime(true);
        // Raised hands live only in each browser's memory: whoever joins later is told about ours (decision 50), after a moment so their listener exists.
        if (myHandRef.current) setTimeout(() => void room.localParticipant.publishData(encode({ t: 'hand', up: true }), { reliable: true, destinationIdentities: [p.identity] }).catch(() => undefined), 800);
      })
      .on(RoomEvent.ParticipantDisconnected, (p: RemoteParticipant) => {
        onGone(p);
        if (policyRef.current.joinLeaveSound) chime(false);
      })
      .on(RoomEvent.DataReceived, onData)
      .on(RoomEvent.LocalTrackPublished, (pub) => {
        if (pub.source === Track.Source.Camera && pub.track) bgCamera.set(pub.track, pauseCameraInBackground(pub.track));
        if (pub.source === Track.Source.ScreenShare) setSharing(true);
      })
      .on(RoomEvent.LocalTrackUnpublished, (pub) => {
        if (pub.track) bgCamera.get(pub.track)?.();
        // Also when sharing ends outside the app (the browser's own "Stop sharing" bar, a closed window).
        if (pub.source === Track.Source.ScreenShare) setSharing(false);
      })
      .on(RoomEvent.RoomMetadataChanged, (metadata: string) => {
        setSpotlightId(parseRoomSpotlight(metadata));
        setPolicy(parseRoomPolicy(metadata));
        setLivePerm(parseLivePerms(metadata));
        const lk = parseRoomLocked(metadata);
        if (lk !== null) setLocked(lk);
      })
      .on(RoomEvent.ParticipantPermissionsChanged, (prev, p) => {
        if (p !== room.localParticipant) return;
        const before = pubOf(prev);
        const now = pubOf(p.permissions);
        setMyPub(now);
        if (managesRef.current) return;
        if (!before.mic && now.mic) setNotice(t(lang, 'nCanTalk'));
        else if (before.mic && !now.mic) setNotice(t(lang, 'nNoTalk'));
        else if (!before.screen && now.screen) setNotice(t(lang, 'nCanShare'));
      })
      // The host side muted this person (or stopped their share): the buttons follow and the person is told why.
      .on(RoomEvent.TrackMuted, (pub, p) => {
        if (p !== room.localParticipant || selfMuting.current) return;
        if (pub.source === Track.Source.Microphone) {
          setMic(false);
          setNotice(t(lang, 'nMutedByHost'));
        } else if (pub.source === Track.Source.Camera && document.visibilityState === 'visible') {
          setCam(false);
          setNotice(t(lang, 'nCamOffByHost'));
        } else if (pub.source === Track.Source.ScreenShare) {
          void room.localParticipant.setScreenShareEnabled(false).catch(() => undefined);
          setNotice(t(lang, 'nShareStopped'));
        }
      })
      .on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
        // Keep the last person who spoke featured instead of flipping back when everyone is silent.
        // Never yourself: the centre stage is for the others (you are always on your own screen).
        const other = speakers.find((s) => !s.isLocal);
        if (other) setSpeakerId(other.identity);
      })
      .on(RoomEvent.ConnectionQualityChanged, (q, p) => {
        if (p.isLocal) setQuality(QUALITY[q] ?? 'unknown');
      })
      .on(RoomEvent.Reconnecting, () => setReconnecting(true))
      .on(RoomEvent.Reconnected, () => setReconnecting(false))
      .on(RoomEvent.AudioPlaybackStatusChanged, () => setAudioBlocked(!room.canPlaybackAudio))
      .on(RoomEvent.Disconnected, onDisconnected);
    (async () => {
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
          void room.prepareConnection(join.url, join.token).catch(() => undefined);
          // Order matters: the key is in the provider and encryption is on BEFORE connecting and before any track is
          // published, so no frame leaves this browser unencrypted. A failure here throws and nothing connects.
          await e2ee.installKey();
          await room.setE2EEEnabled(true);
        }
        await room.connect(join.url, join.token, relay ? { rtcConfig: { iceTransportPolicy: 'relay' } } : undefined);
        if (cancelled) return;
        setConnected(true);
        // Bring back the chat of the last 24 hours (a reload or a late join), oldest first, before anything newer.
        {
          const myId = room.localParticipant.identity;
          readHistory(historyAccess)
            .then(async (items) => ({ entries: await fromStored(sealer, items), act: await latestState(sealer, items, 'activity'), board: await latestState(sealer, items, 'board') }))
            .then(({ entries, act, board: brd }) => {
              if (cancelled) return;
              if (act) restoreRef.current.act?.(act);
              if (brd) restoreRef.current.board?.(brd);
              const lines = chatLines(
                entries,
                { me: myId, nameOf: (id) => room.remoteParticipants.get(id)?.name || '', youLabel: t(lang, 'you'), nextId: () => ++lineId.current, seen: seenMsg.current },
              );
              if (lines.length) setLines((l) => [...lines, ...l].slice(-199));
            })
            .catch(() => undefined);
        }
        setSpotlightId(parseRoomSpotlight(room.metadata));
        const pol = parseRoomPolicy(room.metadata);
        setPolicy(pol);
        setLivePerm(parseLivePerms(room.metadata));
        {
          const lk = parseRoomLocked(room.metadata);
          if (lk !== null) setLocked(lk);
        }
        setMyPub(pubOf(room.localParticipant.permissions));
        sync();
        // Start state from the host's settings (mute on entry, video off); the server mutes the same at its first sight.
        const start = startMedia(pol, { mic: initialMedia?.mic ?? true, cam: initialMedia?.cam ?? true }, { host: join.isHost, manager: join.isHost });
        if (!pubOf(room.localParticipant.permissions).mic) start.mic = false; // the host side closed the microphones
        setMic(start.mic);
        setCam(start.cam);
        // Microphone and camera start separately: a refused or busy camera must not also silence a working microphone.
        // They start at the same time, so the camera (often the slower device to open) does not wait for the microphone
        // to be published first; the permission was already given in the pre-join screen, so no second prompt appears.
        await Promise.all([
          (async () => {
            try {
              await room.localParticipant.setMicrophoneEnabled(start.mic);
              const v = room.localParticipant.getTrackPublication(Track.Source.Microphone)?.audioTrack?.mediaStreamTrack.getSettings().noiseSuppression;
              setNoiseOn(typeof v === 'boolean' ? v : null);
            } catch (e) {
              setError(mediaErrorText(lang, undefined, e));
              setMic(false);
            }
          })(),
          (async () => {
            try {
              await room.localParticipant.setCameraEnabled(start.cam);
            } catch (e) {
              setError(mediaErrorText(lang, undefined, e));
              setCam(false);
            }
          })(),
        ]);
        if (cancelled) return;
        sync();
        startCallService(); // Android app: microphone and camera keep working with the screen off (decision 123)
      } catch {
        // An aborted attempt of a discarded room (React StrictMode remount) is not an error for the user.
        if (!cancelled) setConnectFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      stopCallService();
      bgCamera.forEach((stop) => stop());
      void room.disconnect().finally(() => e2ee?.dispose());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [join.token, e2eeKey, e2eeMod, attempt]);

  // Role follows promotions and demotions: the server sets the `role` attribute on the participant, so a change is picked up
  // at once and members only re-check every 30 s as a safety net. Managers keep the 3 s poll: join requests have no push.
  useEffect(() => {
    if (guest) return;
    let stop = false;
    let seen = false;
    const tick = async () => {
      try {
        const tk = await getToken();
        const me = await api.me(tk, code);
        if (stop) return;
        // A promotion or demotion after joining is said once (Zoom: "You are now a co-host").
        if (seen && me.role !== roleRef.current && roleRef.current !== 'host' && me.role !== 'host') {
          setNotice(t(lang, me.role === 'cohost' ? 'nNowCohost' : 'nNoLongerCohost'));
        }
        seen = true;
        setRole(me.role);
        if (me.role !== 'member') {
          const [list, co] = await Promise.all([api.listRequests(tk, code), api.cohosts(tk, code)]);
          if (!stop) {
            const gone = lastRequests.current.filter((r) => !list.some((x) => x.id === r.id) && !decidedHere.current.has(r.id));
            if (gone.length === 1) setNotice(fmt(t(lang, 'nLeftWaiting'), { name: gone[0]!.display_name }));
            else if (gone.length > 1) setNotice(fmt(t(lang, 'nLeftWaitingMany'), { n: gone.length }));
            lastRequests.current = list;
            setRequests(list);
            setCohostIds(co);
          }
        } else if (!stop) {
          setRequests([]);
          setCohostIds([]);
        }
      } catch {
        /* transient: try again on the next tick */
      }
    };
    roleCheckRef.current = () => void tick();
    let id: ReturnType<typeof setTimeout> | undefined;
    const next = () => {
      id = setTimeout(async () => {
        if (document.visibilityState !== 'hidden') await tick();
        if (!stop) next();
      }, roleRef.current === 'member' ? MEMBER_ROLE_CHECK_MS : FRESH.live.refetchInterval);
    };
    void tick().then(() => { if (!stop) next(); });
    return () => {
      stop = true;
      clearTimeout(id);
      roleCheckRef.current = null;
    };
  }, [code, getToken, guest]);

  // The server marks a promotion or demotion on the participant itself: check the role at once instead of waiting.
  useEffect(() => {
    const room = connected ? roomRef.current : null;
    if (!room) return;
    const onAttrs = (changed: Record<string, string>, p: Participant) => {
      if (p === room.localParticipant && 'role' in changed) roleCheckRef.current?.();
    };
    room.on(RoomEvent.ParticipantAttributesChanged, onAttrs);
    return () => void room.off(RoomEvent.ParticipantAttributesChanged, onAttrs);
  }, [connected]);

  // The person's own background images: decoded once from this browser's storage into object URLs (never uploaded).
  useEffect(() => {
    let stop = false;
    let urls: string[] = [];
    void listCustom().then((list) => {
      if (stop) return;
      urls = list.map((c) => URL.createObjectURL(c.blob));
      setCustoms(list.map((c, i) => ({ id: c.id, url: urls[i]! })));
    });
    return () => {
      stop = true;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  // Applies the effects to the live camera track whenever the choice, the camera or the connection changes.
  useEffect(() => {
    const room = roomRef.current;
    if (!connected || !cam || !room) return;
    const track = room.localParticipant.getTrackPublication(Track.Source.Camera)?.videoTrack as LocalVideoTrack | undefined;
    if (!track) return;
    const bg: BgMode =
      fx.bg === 'blur'
        ? { kind: 'blur' }
        : fx.bg.startsWith('img:')
          ? { kind: 'image', url: builtInUrl(fx.bg.slice(4) as BuiltInBackground) }
          : fx.bg.startsWith('custom:')
            ? (() => {
                const c = customs.find((x) => `custom:${x.id}` === fx.bg);
                return c ? ({ kind: 'image', url: c.url } as const) : ({ kind: 'none' } as const);
              })()
            : { kind: 'none' };
    const wanted = { bg: fxSupport.background ? bg : ({ kind: 'none' } as const), lowLight: fx.lowLight && fxSupport.lowLight };
    applyCameraFx(track, wanted).catch(() => {
      setError(t(lang, 'errBlur'));
      setFxState((f) => ({ ...f, bg: 'none' }));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, cam, fx, customs]);

  // Picture-in-picture: closes with the call; Chrome may open it by itself when the tab is hidden during a call.
  useEffect(() => () => pipWin?.close(), [pipWin]);
  useEffect(() => {
    const onLeavePip = () => setVideoPip(false);
    document.addEventListener('leavepictureinpicture', onLeavePip, true);
    return () => document.removeEventListener('leavepictureinpicture', onLeavePip, true);
  }, []);

  // Polls, Q&A and the whiteboard: data-channel state in the browsers only; the API records that events happened, never content.
  const recordActivity = useCallback(
    (e: ActivityEvent) => {
      if (guest) return;
      void getToken()
        .then((tk) => api.activity(tk, code, e))
        .catch(() => undefined);
    },
    [guest, getToken, code],
  );
  const liveRoom = connected ? roomRef.current : null;
  const activity = useActivity(liveRoom, connected && policy.activities, panel, recordActivity, persistState('activity'));
  const board = useBoard(liveRoom, connected && policy.activities, panel === 'board', (grant) => recordActivity(grant ? 'board.draw.grant' : 'board.draw.revoke'), persistState('board'));
  restoreRef.current = { act: activity.restore, board: board.restore };
  // Local recording (owner decision 2026-12-15): whoever the host's "Who may record" names, or someone the host side allowed,
  // records the meeting in this browser into a file on this computer. The server only holds the consent flag (and checks
  // the same rule); E2EE meetings record the same way.
  const myId = liveRoom?.localParticipant.identity ?? '';
  const mayRecord = mayRecordLocally(policy.record, role, !!livePerm.allow?.[myId]?.record, guest);
  const localRec = useLocalRecording({
    room: liveRoom,
    title: join.title,
    allowed: mayRecord,
    setFlag: guest ? undefined : async (s) => api.localRecording(await getToken(), code, s),
    onError: (k) => setError(t(lang, LREC_ERROR[k])),
    onSaved: (name, disk) => name && setNotice(fmt(t(lang, disk ? 'lrSavedDisk' : 'lrSavedMemory'), { name })),
  });
  // Somebody else starts recording (or was already when this person joined): said once in words, besides the badge.
  const toldRec = useRef(new Set<string>());
  useEffect(() => {
    const fresh = localRec.others.filter((r) => !toldRec.current.has(r.id));
    toldRec.current = new Set(localRec.others.map((r) => r.id));
    if (fresh.length) setNotice(fmt(t(lang, 'lrNoticeOther'), { name: fresh.map((r) => r.name).join(', ') }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localRec.others.map((r) => r.id).join('|')]);
  // "You are muted" when the person talks with the microphone off (measured locally on the open, muted track).
  const [mutedTalk, hideMutedTalk] = useTalkingWhileMuted(liveRoom?.localParticipant.getTrackPublication(Track.Source.Microphone)?.audioTrack?.mediaStreamTrack, !mic);

  const room = roomRef.current;
  if (e2eeMeeting && (!e2eeKey || e2eeUnsupported)) {
    return (
      <E2eeGate
        lang={lang}
        title={join.title}
        unsupported={e2eeUnsupported}
        onKey={(k) => {
          storeKey(code, k);
          setE2eeKey(k);
        }}
        onLeave={onLeave}
      />
    );
  }
  const toggle = async (kind: 'mic' | 'cam') => {
    if (!room || inflight.current.has(kind)) return;
    // Microphones closed by the host side: the button raises the hand instead (Zoom's "Ask to speak").
    if (kind === 'mic' && !mic && !myPub.mic && !manages) {
      if (!myHand) void toggleHand();
      setNotice(t(lang, 'nNoTalk'));
      return;
    }
    inflight.current.add(kind);
    selfMuting.current = true;
    try {
      if (kind === 'mic') {
        await room.localParticipant.setMicrophoneEnabled(!mic);
        setMic(!mic);
      } else {
        await room.localParticipant.setCameraEnabled(!cam);
        setCam(!cam); // the effects are re-applied to the new camera track by the effect above
      }
    } catch (e) {
      setError(mediaErrorText(lang, undefined, e));
    } finally {
      selfMuting.current = false;
      inflight.current.delete(kind);
    }
  };
  const toggleShare = async () => {
    if (!room) return;
    if (sharing) {
      await room.localParticipant.setScreenShareEnabled(false).catch(() => undefined);
      setSharing(false);
      setShareSurface(null);
      return;
    }
    if (!manages && !myPub.screen) {
      setNotice(t(lang, 'nNoShare'));
      return;
    }
    // One share at a time (as in Zoom): the host side can stop the other one from the person's menu.
    const other = participants.find((x) => !x.isLocal && x.getTrackPublication(Track.Source.ScreenShare));
    if (other) {
      setError(fmt(t(lang, 'shBusy'), { name: other.name || other.identity }));
      return;
    }
    setShareAsk('browser');
  };
  /** Opens the browser's picker for the chosen kind and publishes the result (replacing a running share). */
  const startShare = async (choice: ShareChoice) => {
    setShareAsk(null);
    if (!room || inflight.current.has('share')) return;
    inflight.current.add('share');
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia(displayMediaOptions(choice));
      const video = stream.getVideoTracks()[0];
      const audio = stream.getAudioTracks()[0];
      if (!video) throw new Error('no video');
      if (choice !== 'monitor') video.contentHint = 'detail';
      if (room.localParticipant.getTrackPublication(Track.Source.ScreenShare)) await room.localParticipant.setScreenShareEnabled(false);
      await room.localParticipant.publishTrack(video, { source: Track.Source.ScreenShare, name: 'screen' });
      if (audio) {
        // The picture is already published: a refused sound must not take the share down with it (a stopped but still
        // published picture would freeze for everyone while this screen says nothing is shared).
        try {
          await room.localParticipant.publishTrack(audio, { source: Track.Source.ScreenShareAudio, name: 'screen-audio', ...SCREEN_AUDIO_PUBLISH });
        } catch {
          audio.stop();
        }
      }
      setSharing(true);
      setShareSurface((video.getSettings() as { displaySurface?: string }).displaySurface ?? choice);
    } catch (e) {
      stream?.getTracks().forEach((tr) => tr.stop());
      // Closing the picker is a choice, not an error; anything else (not supported, blocked by policy) is said.
      const name = e instanceof Error ? e.name : '';
      if (name !== 'NotAllowedError' && name !== 'AbortError') setError(t(lang, 'clShareFailed'));
    } finally {
      inflight.current.delete('share');
    }
  };
  /** True once the room took the message; false (with the error shown) when it did not. */
  const send = async (s: Signal, opts?: { to?: string; topic?: string }): Promise<boolean> => {
    if (!room) return false;
    try {
      await room.localParticipant.publishData(encode(s), {
        reliable: true,
        topic: opts?.topic,
        destinationIdentities: opts?.to ? [opts.to] : undefined,
      });
      return true;
    } catch {
      setError(t(lang, 'errGeneric'));
      return false;
    }
  };
  const sendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = cleanChatText(draft);
    if (!text || !room) return;
    const toManager = target ? ['host', 'cohost'].includes(room.remoteParticipants.get(target)?.attributes?.['role'] ?? '') : false;
    if (!maySend(policy, 'chat', { manager: manages }, target ? { manager: toManager } : undefined)) {
      setError(t(lang, policy.chat === 'off' ? 'clChatOff' : target ? 'clPrivateOff' : 'clChatHostOnly'));
      return;
    }
    const toName = target ? participants.find((p) => p.identity === target)?.name || target : undefined;
    const sig: Signal = { t: 'chat', text, i: crypto.randomUUID() };
    seenMsg.current.add(sig.i!);
    // A message the room did not take is not shown as sent: the draft stays so it can be sent again.
    if (!(await send(sig, target ? { to: target, topic: 'chat-private' } : { topic: 'chat' }))) return;
    persistChat(sig, target || undefined);
    setLines((l) => [...l.slice(-199), { id: ++lineId.current, from: t(lang, 'you'), text, mine: true, to: toName, priv: Boolean(target) }]);
    setDraft('');
  };
  const readNoise = () => {
    const track = room?.localParticipant.getTrackPublication(Track.Source.Microphone)?.audioTrack;
    const v = track?.mediaStreamTrack.getSettings().noiseSuppression;
    setNoiseOn(typeof v === 'boolean' ? v : null);
  };
  const toggleNoise = async () => {
    const track = room?.localParticipant.getTrackPublication(Track.Source.Microphone)?.audioTrack;
    if (!track) return;
    try {
      const next = !(track.mediaStreamTrack.getSettings().noiseSuppression ?? true);
      await track.restartTrack({ noiseSuppression: next, echoCancellation: true, autoGainControl: true });
      readNoise();
    } catch {
      setError(mediaErrorText(lang));
    }
  };
  // Background effects run in the browser (MediaPipe segmentation, our own origin); low light is a GPU pass. See call/effects.
  const setFx = (next: CamFx) => {
    setFxState(next);
    saveFx(next);
  };
  const chooseBg = (bg: BgChoice) => {
    if (bg !== 'none' && !fxSupport.background) {
      setError(t(lang, 'errBlur'));
      return;
    }
    setFx({ ...fx, bg });
  };
  const toggleBlur = () => chooseBg(fx.bg === 'blur' ? 'none' : 'blur');
  const uploadBg = async () => {
    const file = await pickImageFile();
    if (!file) return;
    try {
      const c = await addCustom(file);
      const url = URL.createObjectURL(c.blob);
      const kept = await listCustom();
      setCustoms((list) => [...list.filter((x) => kept.some((k) => k.id === x.id)), { id: c.id, url }]);
      chooseBg(`custom:${c.id}`);
    } catch {
      setError(t(lang, 'fxErrImage'));
    }
  };
  const dropCustom = async (id: string) => {
    await removeCustom(id).catch(() => undefined);
    setCustoms((list) => list.filter((x) => x.id !== id));
    if (fx.bg === `custom:${id}`) setFx({ ...fx, bg: 'none' });
  };
  const togglePip = async () => {
    try {
      if (pipSupport === 'document') {
        if (pipWin) {
          pipWin.close();
          return;
        }
        const w = await openDocumentPip();
        if (!w) return;
        w.addEventListener('pagehide', () => setPipWin(null), { once: true });
        setPipWin(w);
      } else if (pipSupport === 'video') {
        setVideoPip(await toggleVideoPip());
      }
    } catch {
      /* refused by the browser (no user gesture, or nothing to show) */
    }
  };
  const fileError = (e: unknown): string => {
    return t(lang, fileErrorKey(e instanceof ApiError ? e.detail : ''));
  };
  const attach = async (file: File | undefined) => {
    if (!file || !room) return;
    if (file.size > MAX_FILE_BYTES) {
      setError(t(lang, 'errFileSize'));
      return;
    }
    try {
      const up = await api.uploadFile(await getToken(), code, file);
      const sig: Signal = { t: 'file', id: up.id, name: up.name, size: up.size, i: crypto.randomUUID() };
      seenMsg.current.add(sig.i!);
      if (!(await send(sig, target ? { to: target, topic: 'chat-private' } : { topic: 'chat' }))) return;
      persistChat(sig, target || undefined);
      const toName = target ? participants.find((p) => p.identity === target)?.name || target : undefined;
      setLines((l) => [...l.slice(-199), { id: ++lineId.current, from: t(lang, 'you'), text: '', mine: true, to: toName, priv: Boolean(target), file: up }]);
    } catch (e) {
      setError(fileError(e));
    }
  };
  const saveFile = async (f: { id: string; name: string }) => {
    try {
      const blob = await api.downloadFile(await getToken(), code, f.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = f.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      setError(t(lang, 'errGeneric'));
    }
  };
  const toggleHand = async () => {
    const up = !myHand;
    setMyHand(up);
    await send({ t: 'hand', up });
  };
  const react = async (e: Reaction) => {
    if (!maySend(policy, 'reaction', { manager: manages })) {
      setError(t(lang, 'clReactionsOff'));
      return;
    }
    const id = room?.localParticipant.identity;
    if (id) {
      setReactions((r) => ({ ...r, [id]: e }));
      setTimeout(() => setReactions((r) => (r[id] === e ? Object.fromEntries(Object.entries(r).filter(([k]) => k !== id)) : r)), 3500);
    }
    await send({ t: 'react', e });
  };
  /** True when the call succeeded; false with the error shown. */
  const hostCall = async (fn: (token: string) => Promise<unknown>, key?: string): Promise<boolean> => {
    if (key && inflight.current.has(key)) return false;
    if (key) inflight.current.add(key);
    try {
      await fn(await getToken());
      return true;
    } catch {
      setError(t(lang, 'errGeneric'));
      return false;
    } finally {
      if (key) inflight.current.delete(key);
    }
  };
  const lowerHand = (id: string) => {
    void send({ t: 'ctl', op: 'hand-down' }, { to: id });
    setHands((h) => ({ ...h, [id]: false }));
  };

  // Plain props for the presentational layer. Local participant first: that order is the stable ring order.
  const guestsAllowed = guestMode !== undefined && guestMode !== 'off';
  const views: ParticipantView[] = participants.map((p, i) => ({
    id: p.identity,
    guest: p.identity.startsWith('guest:'),
    sharing: !!p.getTrackPublication(Track.Source.ScreenShare),
    ...(manages && i !== 0 && !isManagerRole(p.attributes?.role)
      ? {
          may: mayPublish(policy, livePerm, guestsAllowed, p.identity),
          allowed: { mic: !!livePerm.allow?.[p.identity]?.mic, screen: !!livePerm.allow?.[p.identity]?.screen, record: !!livePerm.allow?.[p.identity]?.record },
        }
      : {}),
    name: (p.name || p.identity) + (p.identity.startsWith('guest:') ? ` (${t(lang, 'hGuestLabel')})` : ''),
    local: i === 0,
    speaking: p.isSpeaking,
    ...(i !== 0 && QUALITY[p.connectionQuality] ? { quality: QUALITY[p.connectionQuality] } : {}),
    micMuted: p.getTrackPublication(Track.Source.Microphone)?.isMuted !== false,
    camOn: (() => {
      const c = p.getTrackPublication(Track.Source.Camera);
      return !!c?.track && !c.isMuted;
    })(),
    handUp: i === 0 ? myHand : !!hands[p.identity],
    reaction: reactions[p.identity] ?? null,
    isCohost: cohostIds.includes(p.identity),
    pinned: pinnedId === p.identity,
    spotlit: spotlightId === p.identity,
    ...(avatarOf(p.attributes) ? { avatarUrl: avatarOf(p.attributes)! } : {}),
    ...(cards[p.identity] ? { subtitle: cards[p.identity] } : {}),
  }));
  const sharerLk = participants.find((p) => p.getTrackPublication(Track.Source.ScreenShare)?.track);
  const sharer = sharerLk ? (views.find((v) => v.id === sharerLk.identity) ?? null) : null;
  const manage: ManageActions | null = manages
    ? {
        isHost: role === 'host',
        recordRule: policy.record,
        onMute: (id) => void hostCall((tk) => api.mute(tk, code, id), `mute:${id}`),
        onStopVideo: (id) => void hostCall((tk) => api.mute(tk, code, id, 'video'), `video:${id}`),
        onStopShare: (id) => void hostCall((tk) => api.mute(tk, code, id, 'screen'), `screen:${id}`),
        onAllow: (id, what, allow) =>
          void hostCall(
            (tk) =>
              api.setParticipantPermissions(tk, code, id, { [what]: allow }).then((r) =>
                setLivePerm((l) => {
                  const rest = { ...(l.allow ?? {}) };
                  if (r.mic || r.screen || r.record) rest[id] = { ...(r.mic ? { mic: true } : {}), ...(r.screen ? { screen: true } : {}), ...(r.record ? { record: true } : {}) };
                  else delete rest[id];
                  return { ...l, allow: rest };
                }),
              ),
            `allow:${id}`,
          ),
        onAskUnmute: (id) => void send({ t: 'ctl', op: 'unmute' }, { to: id }),
        onLowerHand: lowerHand,
        onLowerAllHands: () => Object.entries(hands).forEach(([id, up]) => up && lowerHand(id)),
        perms: effectivePerms(policy, livePerm, guestsAllowed),
        onPerms: (patch) => void hostCall((tk) => api.setPermissions(tk, code, patch).then((r) => setLivePerm((l) => ({ ...l, ...r }))), 'perms'),
        onRemove: (id) => setRemoveTarget({ id, name: views.find((v) => v.id === id)?.name || id }),
        onToggleCohost: (id) => void hostCall((tk) => api.setCohost(tk, code, id, !cohostIds.includes(id)).then(() => setCohostIds((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]))), `cohost:${id}`),
        onSpotlight: (id) => void hostCall((tk) => api.spotlight(tk, code, id).then((r) => setSpotlightId(r.spotlight))),
        onMuteAll: () => setMuteAllAsk(true),
      }
    : null;
  const nameOf = (id: string) => {
    const p = participants.find((x) => x.identity === id);
    return p ? p.name || p.identity : id;
  };
  // The person shown in the picture-in-picture window: the same choice as the centre of the stage.
  const pipFeaturedId = pickFeatured(
    participants.map((x) => x.identity),
    { sharerId: sharerLk?.identity, speakerId, spotlightId, pinnedId },
  );
  const pipFeatured = participants.find((x) => x.identity === pipFeaturedId && !x.isLocal) ?? participants.find((x) => !x.isLocal) ?? null;
  // The host's chat and reaction rules, as the sender sees them: the controls say so before anything is tried.
  const chatTargetManager = target ? ['host', 'cohost'].includes(room?.remoteParticipants.get(target)?.attributes?.['role'] ?? '') : false;
  const chatBlocked = maySend(policy, 'chat', { manager: manages }, target ? { manager: chatTargetManager } : undefined)
    ? undefined
    : t(lang, policy.chat === 'off' ? 'clChatOff' : target ? 'clPrivateOff' : 'clChatHostOnly');
  let relay = false;
  try {
    relay = localStorage.getItem('relayMode') === '1';
  } catch {
    /* storage unavailable */
  }

  return (
    <>
    <CallView
      lang={lang}
      title={join.title}
      connected={connected}
      connectFailed={connectFailed}
      onRetryConnect={() => {
        setConnectFailed(false);
        setAttempt((n) => n + 1);
      }}
      reconnecting={reconnecting}
      quality={quality}
      clock={{ startedAt: join.startedAt, endsAt: join.endsAt }}
      error={error}
      onDismissError={() => setError(null)}
      errorPersistent={error === t(lang, 'e2eeWrongKey')}
      reactionsOff={!maySend(policy, 'reaction', { manager: manages })}
      chatOff={!manages && policy.chat === 'off'}
      participants={views}
      speakerId={speakerId}
      sharer={sharer}
      renderMedia={(kind, pv) => {
        const p = participants.find((x) => x.identity === pv.id);
        return p ? <LiveMedia p={p} kind={kind} local={pv.local} /> : null;
      }}
      role={role}
      manage={manage}
      locked={locked}
      onLock={manages ? () => void hostCall((tk) => api.lock(tk, code, !locked).then((r) => setLocked(r.locked)), 'lock') : undefined}
      requests={requests.map((r) => ({ id: r.id, name: (r.display_name || r.email || '') + (r.guest ? ` (${t(lang, 'hGuestLabel')})` : '') }))}
      onDecide={(id, admit) => {
        decidedHere.current.add(id);
        void hostCall((tk) => api.decide(tk, code, id, admit).then(() => setRequests((x) => x.filter((y) => y.id !== id))));
      }}
      mic={mic}
      cam={cam}
      sharing={sharing}
      canShare={typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function'}
      micLocked={!manages && !myPub.mic}
      shareLocked={!manages && !myPub.screen}
      shareSurface={shareSurface}
      onShareInstead={() => setShareAsk('window')}
      handUp={myHand}
      noiseOn={noiseOn}
      blurOn={fx.bg === 'blur'}
      relay={relay}
      onMic={() => void toggle('mic')}
      onCam={() => void toggle('cam')}
      onShare={() => void toggleShare()}
      onHand={() => void toggleHand()}
      onReact={(e) => void react(e)}
      onNoise={() => void toggleNoise()}
      onBlur={toggleBlur}
      onBackground={() => setBgOpen(true)}
      lowLightOn={fx.lowLight}
      onLowLight={fxSupport.lowLight ? () => setFx({ ...fx, lowLight: !fx.lowLight }) : undefined}
      pip={pipSupport ? { active: !!pipWin || videoPip, onToggle: () => void togglePip() } : undefined}
      spotlightId={spotlightId}
      pinnedId={pinnedId}
      onPin={(id) => setPinnedId((cur) => (cur === id ? null : id))}
      notices={
        <>
          {audioBlocked ? (
            <Alert tone="info" className="dv-notice">
              <Button variant="primary" size="sm" onClick={() => void roomRef.current?.startAudio().then(() => setAudioBlocked(false))} data-testid="audio-tap">{t(lang, 'audioTap')}</Button>
            </Alert>
          ) : null}
          {notice ? <Alert tone="info" className="dv-notice" onDismiss={() => setNotice(null)} dismissLabel={t(lang, 'uiDismiss')}>{notice}</Alert> : null}
          {mutedTalk ? (
            <Alert tone="info" className="dv-notice" onDismiss={hideMutedTalk} dismissLabel={t(lang, 'uiDismiss')}>
              <span data-testid="muted-talk">{t(lang, 'clYouAreMuted')}</span>
            </Alert>
          ) : null}
          {askUnmute && !mic ? (
            <Alert tone="info" className="dv-notice dv-share-note" onDismiss={() => setAskUnmute(false)} dismissLabel={t(lang, 'uiDismiss')}>
              <span data-testid="ask-unmute">{t(lang, 'nAskUnmute')}</span>
              <Button size="sm" variant="primary" data-testid="ask-unmute-yes" onClick={() => { setAskUnmute(false); void toggle('mic'); }}>{t(lang, 'nUnmuteNow')}</Button>
            </Alert>
          ) : null}
          {isLive(localRec.state) || localRec.state === 'stopping' ? (
            <RecorderPanel
              lang={lang}
              state={localRec.state as 'recording' | 'paused' | 'stopping'}
              elapsedMs={localRec.elapsedMs}
              bytes={localRec.bytes}
              perHour={localRec.perHour}
              toDisk={localRec.toDisk}
              fileName={localRec.fileName}
              memoryWarn={localRec.memoryWarn}
              onPause={localRec.pause}
              onResume={localRec.resume}
              onStop={() => void localRec.stop()}
            />
          ) : null}
          {activity.lastPoll && panel !== 'polls' ? (
            <Alert tone="info" className="dv-notice" onDismiss={activity.clearLastPoll} dismissLabel={t(lang, 'uiDismiss')}>
              <span data-testid="poll-notice">{fmt(t(lang, 'annPoll'), { q: activity.lastPoll.q })}</span>{' '}
              <Button
                size="sm"
                variant="primary"
                data-testid="poll-notice-open"
                onClick={() => {
                  setPanel('polls');
                  activity.markSeen('polls');
                  activity.clearLastPoll();
                }}
              >
                {t(lang, 'pollVote')}
              </Button>
            </Alert>
          ) : null}
        </>
      }
      onMoreOpen={readNoise}
      // The host side chooses between leaving (the others carry on) and ending the meeting for everyone.
      onLeave={manages && !guest ? () => setLeaveAsk(true) : onLeave}
      panel={panel}
      onPanel={(id) => {
        setPanel(id);
        if (id === 'chat') setUnread(0);
        if (id === 'polls') {
          activity.markSeen('polls');
          activity.clearLastPoll();
        }
        if (id === 'qa') activity.markSeen('qa');
        if (id === 'board') board.clearActivity();
      }}
      activities={policy.activities ? { polls: activity.unseen.polls, qa: activity.unseen.qa, board: board.activity } : undefined}
      onRenameSelf={!guest && (manages || policy.rename) ? () => { setRenameText(room?.localParticipant.name ?? ''); setRenameOpen(true); } : undefined}
      activityPanel={
        panel === 'polls' ? (
          <PollsPanel
            lang={lang}
            polls={activity.state.polls}
            manager={activity.manager}
            managersPresent={activity.managersPresent}
            onCreate={(poll) => activity.send({ t: 'poll.open', poll })}
            onEnd={(id) => activity.send({ t: 'poll.close', id })}
            onVote={(id, choices) => activity.send({ t: 'poll.vote', id, choices })}
            onCsv={() => saveBlob(new Blob([pollsCsv(activity.state.polls, nameOf)], { type: 'text/csv;charset=utf-8' }), `${fileBase(join.title, 'meeting')}-polls-${stamp()}.csv`)}
            onClose={() => setPanel(null)}
          />
        ) : panel === 'qa' ? (
          <QaPanel
            lang={lang}
            questions={visibleQuestions(activity.state.qa, activity.manager, qaSort)}
            manager={activity.manager}
            anonAllowed={activity.state.anon}
            myId={room?.localParticipant.identity ?? ''}
            sort={qaSort}
            onSort={setQaSort}
            onAsk={(text, anon) => activity.send({ t: 'qa.ask', id: crypto.randomUUID().toLowerCase(), text, anon })}
            onVote={(id, up) => activity.send({ t: 'qa.vote', id, up })}
            onMod={(id, op) => activity.send({ t: 'qa.mod', id, op })}
            onAnonAllowed={(on) => activity.send({ t: 'qa.cfg', anon: on })}
            onCsv={() => saveBlob(new Blob([qaCsv(activity.state.qa, t(lang, 'qaAnonName'))], { type: 'text/csv;charset=utf-8' }), `${fileBase(join.title, 'meeting')}-qa-${stamp()}.csv`)}
            onClose={() => setPanel(null)}
          />
        ) : panel === 'board' ? (
          <BoardPanel
            lang={lang}
            board={board}
            others={participants.filter((x) => !x.isLocal).map((x) => ({ id: x.identity, name: x.name || x.identity, manager: isManagerRole(x.attributes?.role) }))}
            title={join.title}
            e2ee={e2eeMeeting}
            onClose={() => setPanel(null)}
          />
        ) : null
      }
      unread={unread}
      chat={{ lines, target, onTarget: setTarget, draft, onDraft: setDraft, onSend: (e) => void sendChat(e), onAttach: (f) => void attach(f), onSave: (f) => void saveFile(f), noFiles: e2eeMeeting || guest, guest, blocked: chatBlocked, fetchBlob: async (f) => api.downloadFile(await getToken(), code, f.id) }}
      layout={layout}
      onLayout={setLayout}
      invite={
        guest
          ? undefined
          : {
              code: formatCode(code),
              title: join.title,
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
            }
      }
      devices={
        liveRoom && typeof liveRoom.switchActiveDevice === 'function'
          ? {
              canPickSpeaker: typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype,
              list: async (kind) => (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === kind && d.deviceId).map((d) => ({ id: d.deviceId, label: d.label })),
              active: (kind) => liveRoom.getActiveDevice(kind),
              pick: async (kind, id) => {
                if (!(await liveRoom.switchActiveDevice(kind, id, true))) throw new Error('device');
              },
            }
          : undefined
      }
      e2ee={e2eeMeeting ? { on: e2eeOn, mismatch: e2eeMismatch } : { off: true }}
      guests={
        !guest && guestMode !== undefined && (guestMax !== 'off' || guestMode !== 'off')
          ? { value: guestMode, max: guestMax, onChange: (m) => void hostCall((tk) => api.setGuests(tk, code, m).then((r) => setGuestMode(r.guest_mode))) }
          : undefined
      }
      recording={(() => {
        const mine = isLive(localRec.state) || localRec.state === 'stopping';
        const by = [...localRec.others.map((r) => ({ name: r.name, paused: r.paused })), ...(isLive(localRec.state) ? [{ name: t(lang, 'you'), paused: localRec.state === 'paused' }] : [])];
        return {
          on: by.length > 0 || localRec.legacy,
          by,
          mine,
          busy: localRec.state === 'starting' || localRec.state === 'stopping',
          onToggle: mayRecord && localRec.supported ? () => (mine ? void localRec.stop() : setRecAsk(true)) : undefined,
          unsupported: mayRecord && !localRec.supported,
          onLocked: !mayRecord && !guest && localRec.supported ? () => setNotice(t(lang, 'lrAskHost')) : undefined,
        };
      })()}
    />
    <ShareDialog lang={lang} open={shareAsk !== null} initial={shareAsk ?? 'browser'} onClose={() => setShareAsk(null)} onStart={(c) => void startShare(c)} />
    <BackgroundPicker
      lang={lang}
      open={bgOpen}
      onClose={() => setBgOpen(false)}
      value={fx.bg}
      onChange={chooseBg}
      customs={customs}
      onUpload={() => void uploadBg()}
      onRemoveCustom={(id) => void dropCustom(id)}
      supported={fxSupport.background}
      camOn={cam}
    />
    {pipWin ? (
      <PipWindow
        win={pipWin}
        lang={lang}
        featured={pipFeatured}
        name={pipFeatured ? pipFeatured.name || pipFeatured.identity : ''}
        mic={mic}
        cam={cam}
        onMic={() => void toggle('mic')}
        onCam={() => void toggle('cam')}
        onLeave={() => {
          pipWin.close();
          if (manages && !guest) {
            window.focus();
            setLeaveAsk(true);
          } else onLeave();
        }}
      />
    ) : null}
    <Dialog
      open={muteAllAsk}
      onClose={() => setMuteAllAsk(false)}
      title={t(lang, 'muteAllTitle')}
      closeLabel={t(lang, 'cancel')}
      footer={
        <>
          <Button variant="secondary" data-testid="mute-all-cancel" onClick={() => setMuteAllAsk(false)}>{t(lang, 'cancel')}</Button>
          <Button
            variant="danger"
            data-testid="mute-all-confirm"
            onClick={() => {
              setMuteAllAsk(false);
              void hostCall((tk) => api.muteAll(tk, code).then((r) => setNotice(fmt(t(lang, 'muteAllDone'), { n: r.muted }))));
            }}
          >
            {t(lang, 'muteAll')}
          </Button>
        </>
      }
    >
      <p>{t(lang, 'muteAllBody')}</p>
    </Dialog>
    <Dialog
      open={removeTarget !== null}
      onClose={() => setRemoveTarget(null)}
      title={t(lang, 'removeConfirmTitle')}
      closeLabel={t(lang, 'cancel')}
      footer={
        <>
          <Button variant="secondary" data-testid="remove-cancel" onClick={() => setRemoveTarget(null)}>{t(lang, 'cancel')}</Button>
          <Button
            variant="danger"
            data-testid="remove-confirm"
            onClick={() => {
              const id = removeTarget?.id;
              setRemoveTarget(null);
              if (id) void hostCall((tk) => api.remove(tk, code, id));
            }}
          >
            {t(lang, 'removeFromMeeting')}
          </Button>
        </>
      }
    >
      <p>{t(lang, 'removeConfirmBody')} <strong>{removeTarget?.name}</strong></p>
    </Dialog>
    <StartRecordingDialog
      lang={lang}
      open={recAsk}
      toDisk={localRec.toDisk}
      onClose={() => setRecAsk(false)}
      onStart={() => {
        setRecAsk(false);
        void localRec.start();
      }}
    />
    <RenameDialog
      lang={lang}
      open={renameOpen}
      initial={renameText}
      onClose={() => setRenameOpen(false)}
      onSave={(name) => {
        void (async () => {
          try {
            await api.rename(await getToken(), code, name);
          } catch (e) {
            setError(e instanceof ApiError && e.code === 'rename_off' ? t(lang, 'clRename') : t(lang, 'errGeneric'));
          }
        })();
      }}
    />
    <Dialog
      open={leaveAsk}
      onClose={() => setLeaveAsk(false)}
      title={t(lang, 'leaveConfirmTitle')}
      closeLabel={t(lang, 'leaveStay')}
      footer={
        <>
          <Button variant="secondary" data-testid="leave-stay" onClick={() => setLeaveAsk(false)}>{t(lang, 'leaveStay')}</Button>
          <Button variant={manages && !guest ? 'secondary' : 'danger'} data-testid="leave-confirm" onClick={() => { setLeaveAsk(false); onLeave(); }}>{t(lang, 'leave')}</Button>
          {manages && !guest ? (
            <Button
              variant="danger"
              data-testid="end-for-all"
              onClick={() => {
                setLeaveAsk(false);
                // Leave only once the meeting really ended: on failure the host stays, sees the error and can try again.
                void hostCall((tk) => api.endMeeting(tk, code)).then((ok) => ok && onLeave());
              }}
            >
              {t(lang, 'endForAll')}
            </Button>
          ) : null}
        </>
      }
    >
      <p>{t(lang, manages && !guest ? 'leaveHostBody' : 'leaveConfirmBody')}</p>
    </Dialog>
    </>
  );
}
