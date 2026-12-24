import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Track } from 'livekit-client';
import { ApiError, api, type GuestMode, type JoinedResult } from './api';
import { fmt } from './call/announcer';
import { ActivityPanelHost } from './call/ActivityPanelHost';
import { useActivity, type ActivityEvent } from './call/activity/useActivity';
import { AudioSink } from './call/AudioSink';
import { useBoard } from './call/board/useBoard';
import { deviceControl, inviteInfo, recordingView, relayMode } from './call/callProps';
import { CallNotices } from './call/CallNotices';
import { LeaveDialog, MuteAllDialog, RemoveDialog } from './call/CallDialogs';
import { CallView } from './call/CallView';
import { BackgroundPicker } from './call/effects/BackgroundPicker';
import { pickFeatured, type LayoutMode } from './call/layout';
import { LiveMedia } from './call/LiveMedia';
import { StartRecordingDialog } from './call/local-recording/RecorderPanel';
import { useLocalRecording, type LocalRecError } from './call/local-recording/useLocalRecording';
import { useTalkingWhileMuted } from './call/mutedTalk';
import { PipWindow, usePip } from './call/Pip';
import { mayRecordLocally, maySend } from './call/policy';
import { loadLayout, saveLayout } from './call/prefs';
import { RenameDialog } from './call/RenameDialog';
import { createActions } from './call/session/actions';
import { isManagerAttr } from './call/session/inbound';
import { useCallSession, useSession } from './call/session/useCallSession';
import { ShareDialog, type ShareChoice } from './call/ShareDialog';
import type { PanelId } from './call/types';
import { useCallViews } from './call/useCallViews';
import { useCameraFx } from './call/useCameraFx';
import { keepScreenOn } from './call/wake-lock';
import { useE2eeKey } from './call/useE2eeKey';
import { useRecorderNotice } from './call/useRecorderNotice';
import { E2eeGate } from './e2ee/E2eeGate';
import { t, type Key, type Lang } from './i18n';
import { useBackLayer } from './platform/back';
import { holdUpdates } from './platform/update-check';
import { loadActiveCall, patchActiveCall, type ActiveCall } from './session/activeCall';

export { avatarOf } from './call/useCallViews';

const LREC_ERROR: Record<LocalRecError, Key> = { disk: 'lrErrDisk', write: 'lrErrWrite', start: 'lrErrStart', notAllowed: 'lrErrNotAllowed', revoked: 'lrRevoked', lost: 'lrErrLost' };

/**
 * The call screen as a composition: the session (call/session) owns the connection and its state, the hooks here own what is
 * only on screen (panels, dialogs, layout, camera effects, picture-in-picture), and CallView draws it from plain props.
 */
export function Call({
  join,
  code,
  getToken,
  lang,
  onLeave,
  guest = false,
  initialMedia,
  guestMax = 'off',
  account,
}: {
  join: JoinedResult;
  code: string;
  getToken: () => Promise<string>;
  lang: Lang;
  /** `notice`: what to tell the person on the next screen when the room closed without them pressing Leave. */
  onLeave: (info?: { notice?: Key | null }) => void;
  /** Joined without an account: no member-only calls (role, requests, files, recording) are made and none of their controls shown. */
  guest?: boolean;
  /** What the person chose on the pre-join screen; absent = microphone and camera on. */
  initialMedia?: { mic: boolean; cam: boolean };
  /** The most the organization allows for guests (host side shows the meeting's guest setting within it). */
  guestMax?: GuestMode;
  /** The signed-in account's subject; absent for a guest. */
  account?: string;
}) {
  const e2ee = useE2eeKey(code, join.e2ee === true, join.e2eeAuto === true);
  // A failed first connection shows Retry instead of an endless ring; each Retry is a new session.
  const [attempt, setAttempt] = useState(0);
  const session = useCallSession(
    { url: join.url, token: join.token, e2ee: e2ee.meeting ? { key: e2ee.key, auto: e2ee.auto, mod: e2ee.mod } : null },
    { lang, guest, isHost: join.isHost, code, meetingId: join.meetingId, getToken, initialMedia, locked: join.locked, e2eeMeeting: e2ee.meeting, e2eeKey: e2ee.key, e2eeAuto: e2ee.auto, onLeave, ...(guest && join.guestToken ? { guestToken: join.guestToken } : {}) },
    attempt,
  );
  const st = useSession(session, (s) => s);
  const actions = useMemo(() => createActions(session), [session]);
  const fail = useCallback((m: string) => session.fail(m), [session]);
  const say = useCallback((m: string) => session.say(m), [session]);
  const fetchBlob = useCallback((f: { id: string }) => session.fileBlob(f.id, async () => api.downloadFile(await getToken(), code, f.id)), [session, getToken, code]);
  const liveFor = useMemo(() => (id: string) => session.live.store(id), [session]);
  const manages = st.role !== 'member';
  const liveRoom = st.connected ? st.room : null;
  const devices = useMemo(() => deviceControl(liveRoom), [liveRoom]);

  // After a reload the open panel and the pinned tile come back from the marker of this tab (decisions 72, 78).
  const [restored] = useState<ActiveCall | null>(() => {
    const m = loadActiveCall();
    return m && m.stage === 'call' && m.code === code ? m : null;
  });
  const [panel, setPanel] = useState<PanelId>(restored?.panel ?? null);
  session.chatOpen = panel === 'chat';
  const [pinnedId, setPinnedId] = useState<string | null>(restored?.pin ?? null);
  const [layout, setLayoutState] = useState<LayoutMode>(loadLayout);
  const [leaveAsk, setLeaveAsk] = useState(false);
  const [muteAllAsk, setMuteAllAsk] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<{ id: string; name: string } | null>(null);
  const [shareAsk, setShareAsk] = useState<ShareChoice | null>(null);
  const [recAsk, setRecAsk] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [qaSort, setQaSort] = useState<'top' | 'new'>('top');
  const [draft, setDraft] = useState('');
  const [target, setTarget] = useState(''); // '' = everyone, otherwise a participant identity
  const [guestMode, setGuestMode] = useState<GuestMode | undefined>(join.guestMode);
  const [ownerId, setOwnerId] = useState<string | undefined>();
  // On the host side, also after a promotion in the call: whose meeting it is and its guest setting (the join answer has the
  // latter only for those who came in as host side).
  useEffect(() => {
    if (!manages || guest || !st.connected) return;
    let live = true;
    void (async () => {
      const v = await api.me(await getToken(), code);
      if (!live) return;
      setOwnerId(v.hostId);
      if (v.guestMode) setGuestMode(v.guestMode);
    })().catch(() => undefined);
    return () => void (live = false);
  }, [manages, guest, st.connected, getToken, code]);
  const fxs = useCameraFx(liveRoom, st.cam, lang, fail);
  const pip = usePip();

  // A private chat whose person left goes back to everyone: nothing is sent to someone who is no longer here.
  useEffect(() => {
    if (target && !st.participants.some((p) => !p.isLocal && p.identity === target)) setTarget('');
  }, [target, st.participants]);
  useEffect(() => {
    patchActiveCall({ mic: st.mic, cam: st.cam, panel, pin: pinnedId }); // what a reload of this tab brings back
  }, [st.mic, st.cam, panel, pinnedId]);
  useEffect(() => keepScreenOn(), []); // a phone whose screen goes dark stops the page, and with it the call
  useEffect(() => holdUpdates(), []); // a new deploy never reloads the page during a call
  useEffect(() => {
    if (e2ee.mismatch) session.say(session.tr('e2eeMismatchHint')); // the badge stays red for the whole call
  }, [e2ee.mismatch, session]);

  // Android Back: the innermost open thing closes first (a menu, then a side panel); with nothing open it asks before leaving.
  // Registered first, so every layer opened later is asked before it.
  const unsupported = e2ee.importFailed || st.e2eeUnsupported;
  const gateOpen = e2ee.meeting && (!e2ee.ready || unsupported);
  useBackLayer(true, () => (gateOpen ? onLeave() : setLeaveAsk(true)));
  useBackLayer(panel !== null, () => setPanel(null));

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
  const activity = useActivity(liveRoom, st.connected && st.policy.activities, panel, recordActivity, session.persistState('activity'), { ...session.historyAccess, sealer: session.sealer, rev: st.e2eeGroup });
  const board = useBoard(liveRoom, st.connected && st.policy.activities, panel === 'board', (grant) => recordActivity(grant ? 'board.draw.grant' : 'board.draw.revoke'), session.persistState('board'));
  Object.assign(session.restore, { act: activity.restore, board: board.restore });

  // Local recording (owner decision 2026-12-15): whoever the host's "Who may record" names, or someone the host side allowed,
  // records the meeting in this browser into a file on this computer. The server only holds the consent flag (and checks
  // the same rule); E2EE meetings record the same way.
  const myId = liveRoom?.localParticipant.identity ?? '';
  const mayRecord = mayRecordLocally(st.policy.record, st.role, !!st.livePerm.allow?.[myId]?.record, guest);
  const localRec = useLocalRecording({
    room: liveRoom,
    title: join.title,
    code,
    allowed: mayRecord,
    account,
    setFlag: guest ? undefined : async (s) => api.localRecording(await getToken(), code, s),
    onError: (k) => session.fail(t(lang, LREC_ERROR[k])),
    onSaved: (name, disk) => name && session.say(fmt(t(lang, disk ? 'lrSavedDisk' : 'lrSavedMemory'), { name })),
  });
  useRecorderNotice(localRec.others, say, lang);
  const [mutedTalk, hideMutedTalk] = useTalkingWhileMuted(liveRoom?.localParticipant.getTrackPublication(Track.Source.Microphone)?.audioTrack?.mediaStreamTrack, !st.mic);

  const askMuteAll = useCallback(() => setMuteAllAsk(true), []);
  const { views, sharer, manage } = useCallViews({
    session, actions, st, lang, guest, manages, pinnedId,
    guestsAllowed: guestMode !== undefined && guestMode !== 'off',
    ownerId,
    askRemove: setRemoveTarget,
    askMuteAll,
  });
  const renderMedia = useCallback(
    (kind: 'camera' | 'share', pv: { id: string; local: boolean }) => {
      const p = session.state.participants.find((x) => x.identity === pv.id);
      // Keyed by the LiveKit sid: a rejoin under the same identity is a new Participant, never the old one's media element.
      return p ? <LiveMedia key={p.sid} p={p} kind={kind} local={pv.local} /> : null;
    },
    [session],
  );
  const onPin = useCallback((id: string) => setPinnedId((cur) => (cur === id ? null : id)), []);
  // The person shown in the picture-in-picture window: the same choice as the centre of the stage.
  const pipFeaturedId = pickFeatured(st.participants.map((x) => x.identity), { sharerId: st.sharerId, speakerId: st.speakerId, spotlightId: st.spotlightId, pinnedId });
  const pipFeatured = st.participants.find((x) => x.identity === pipFeaturedId && !x.isLocal) ?? st.participants.find((x) => !x.isLocal) ?? null;
  // The host's chat rules, as the sender sees them: the controls say so before anything is tried.
  const toManager = target ? isManagerAttr(st.room?.remoteParticipants.get(target)) : false;
  const chatBlocked = maySend(st.policy, 'chat', { manager: manages }, target ? { manager: toManager } : undefined) ? undefined : t(lang, st.policy.chat === 'off' ? 'clChatOff' : target ? 'clPrivateOff' : 'clChatHostOnly');
  const filesBlocked = !chatBlocked && !maySend(st.policy, 'chat', { manager: manages }, target ? { manager: toManager } : undefined, true) ? t(lang, 'clFilesOff') : undefined;

  if (e2ee.meeting && (!e2ee.ready || unsupported)) {
    return <E2eeGate lang={lang} title={join.title} unsupported={unsupported} onKey={e2ee.enterKey} onLeave={onLeave} />;
  }

  const sendChat = async (e: FormEvent) => {
    e.preventDefault();
    if (await actions.sendChat(draft, target)) setDraft('');
  };
  const setLayout = (m: LayoutMode) => {
    setLayoutState(m);
    saveLayout(m);
  };
  const openPanel = (id: PanelId) => {
    setPanel(id);
    if (id === 'chat') session.clearUnread();
    if (id === 'polls') {
      activity.markSeen('polls');
      activity.clearLastPoll();
    }
    if (id === 'qa') activity.markSeen('qa');
    if (id === 'board') board.clearActivity();
  };
  const call = (fn: (token: string) => Promise<unknown>, key?: string) => actions.hostCall(fn, key);

  return (
    <>
      <CallView
        lang={lang}
        title={join.title}
        connected={st.connected}
        connectFailed={st.connectFailed}
        onRetryConnect={() => setAttempt((n) => n + 1)}
        reconnecting={st.reconnecting}
        quality={st.quality}
        clock={{ startedAt: join.startedAt, endsAt: join.endsAt }}
        error={st.error}
        onDismissError={() => session.fail(null)}
        errorPersistent={st.errorPersistent}
        reactionsOff={!maySend(st.policy, 'reaction', { manager: manages })}
        chatOff={!manages && st.policy.chat === 'off'}
        participants={views}
        live={liveFor}
        speakerId={st.speakerId}
        sharer={sharer}
        renderMedia={renderMedia}
        role={st.role}
        manage={manage}
        locked={st.locked}
        onLock={manages ? () => void call((tk) => api.lock(tk, code, !st.locked).then((r) => session.store.patch({ locked: r.locked })), 'lock') : undefined}
        requests={st.requests.map((r) => ({ id: r.id, name: (r.display_name || r.email || '') + (r.guest ? ` (${t(lang, 'hGuestLabel')})` : '') }))}
        onDecide={(id, admit) => {
          session.decided(id);
          void call((tk) => api.decide(tk, code, id, admit).then(() => session.dropRequest(id)));
        }}
        mic={st.mic}
        cam={st.cam}
        sharing={st.sharing}
        canShare={typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function'}
        micLocked={!manages && !st.myPub.mic}
        shareLocked={!manages && !st.myPub.screen}
        shareSurface={st.shareSurface}
        onShareInstead={() => setShareAsk('window')}
        handUp={st.myHand}
        noiseOn={st.noiseOn}
        blurOn={fxs.fx.bg === 'blur'}
        relay={relayMode()}
        onMic={() => void actions.toggle('mic')}
        onCam={() => void actions.toggle('cam')}
        onShare={() => void actions.toggleShare(() => setShareAsk('browser'))}
        onHand={() => void actions.toggleHand()}
        onReact={(e) => void actions.react(e)}
        onNoise={() => void actions.toggleNoise()}
        onBlur={fxs.toggleBlur}
        onBackground={fxs.openBackground}
        lowLightOn={fxs.fx.lowLight}
        onLowLight={fxs.support.lowLight ? fxs.toggleLowLight : undefined}
        pip={pip.support ? { active: pip.active, onToggle: () => void pip.toggle() } : undefined}
        spotlightId={st.spotlightId}
        pinnedId={pinnedId}
        onPin={onPin}
        notices={
          <CallNotices
            lang={lang}
            audioBlocked={st.audioBlocked}
            onAudioTap={() => void st.room?.startAudio().then(() => session.store.patch({ audioBlocked: false }))}
            notice={st.notice}
            onDismissNotice={() => session.say(null)}
            mutedTalk={mutedTalk}
            onHideMutedTalk={hideMutedTalk}
            askUnmute={st.askUnmute}
            mic={st.mic}
            onDismissAsk={() => session.store.patch({ askUnmute: false })}
            onUnmute={() => {
              session.store.patch({ askUnmute: false });
              void actions.toggle('mic');
            }}
            localRec={localRec}
            activity={activity}
            panel={panel}
            onOpenPolls={() => {
              setPanel('polls');
              activity.markSeen('polls');
              activity.clearLastPoll();
            }}
          />
        }
        onMoreOpen={actions.readNoise}
        // The host side chooses between leaving (the others carry on) and ending the meeting for everyone.
        onLeave={manages && !guest ? () => setLeaveAsk(true) : onLeave}
        panel={panel}
        onPanel={openPanel}
        activities={st.policy.activities ? { polls: activity.unseen.polls, qa: activity.unseen.qa, board: board.activity } : undefined}
        onRenameSelf={!guest && (manages || st.policy.rename) ? () => setRenameOpen(true) : undefined}
        activityPanel={<ActivityPanelHost lang={lang} panel={panel} activity={activity} board={board} participants={st.participants} title={join.title} e2ee={e2ee.meeting} qaSort={qaSort} onQaSort={setQaSort} onClose={() => setPanel(null)} />}
        unread={st.unread}
        chat={{ lines: st.lines, target, onTarget: setTarget, draft, onDraft: setDraft, onSend: (e) => void sendChat(e), onAttach: (f) => void actions.attach(f, target), onSave: (f) => void actions.saveFile(f), noFiles: e2ee.meeting || guest, filesBlocked, guest, blocked: chatBlocked, fetchBlob }}
        layout={layout}
        onLayout={setLayout}
        invite={guest ? undefined : inviteInfo(code, join.title)}
        devices={devices}
        e2ee={e2ee.meeting ? { on: st.e2eeOn, mismatch: e2ee.mismatch, code: st.e2eeCode } : { off: true }}
        guests={
          !guest && manages && guestMode !== undefined && (guestMax !== 'off' || guestMode !== 'off')
            ? { value: guestMode, max: guestMax, onChange: (m) => void call((tk) => api.setGuests(tk, code, m).then((r) => setGuestMode(r.guest_mode))) }
            : undefined
        }
        recording={recordingView(localRec, { lang, mayRecord, guest, onAsk: () => setRecAsk(true), onLocked: () => session.say(t(lang, 'lrAskHost')) })}
      />
      <AudioSink participants={st.participants} />
      <ShareDialog lang={lang} open={shareAsk !== null} initial={shareAsk ?? 'browser'} onClose={() => setShareAsk(null)} onStart={(c, motion, sound) => { setShareAsk(null); void actions.startShare(c, motion, sound); }} />
      <BackgroundPicker lang={lang} open={fxs.bgOpen} onClose={fxs.closeBackground} value={fxs.fx.bg} onChange={fxs.chooseBg} customs={fxs.customs} onUpload={() => void fxs.uploadBg()} onRemoveCustom={(id) => void fxs.dropCustom(id)} supported={fxs.support.background} camOn={st.cam} />
      {pip.pipWin ? (
        <PipWindow
          win={pip.pipWin}
          lang={lang}
          featured={pipFeatured}
          name={pipFeatured ? pipFeatured.name || pipFeatured.identity : ''}
          mic={st.mic}
          cam={st.cam}
          onMic={() => void actions.toggle('mic')}
          onCam={() => void actions.toggle('cam')}
          onLeave={() => {
            pip.pipWin?.close();
            if (manages && !guest) {
              window.focus();
              setLeaveAsk(true);
            } else onLeave();
          }}
        />
      ) : null}
      <MuteAllDialog
        lang={lang}
        open={muteAllAsk}
        onClose={() => setMuteAllAsk(false)}
        onConfirm={() => {
          setMuteAllAsk(false);
          void call((tk) => api.muteAll(tk, code).then((r) => session.say(fmt(t(lang, 'muteAllDone'), { n: r.muted }))));
        }}
      />
      <RemoveDialog
        lang={lang}
        target={removeTarget}
        onClose={() => setRemoveTarget(null)}
        onConfirm={(id) => {
          setRemoveTarget(null);
          void call((tk) => api.remove(tk, code, id));
        }}
      />
      <StartRecordingDialog lang={lang} open={recAsk} toDisk={localRec.toDisk} onClose={() => setRecAsk(false)} onStart={() => { setRecAsk(false); void localRec.start(); }} />
      <RenameDialog
        lang={lang}
        open={renameOpen}
        initial={st.room?.localParticipant.name ?? ''}
        onClose={() => setRenameOpen(false)}
        onSave={(name) => {
          void (async () => {
            try {
              await api.rename(await getToken(), code, name);
            } catch (e) {
              session.fail(e instanceof ApiError && e.code === 'rename_off' ? t(lang, 'clRename') : t(lang, 'errGeneric'));
            }
          })();
        }}
      />
      <LeaveDialog
        lang={lang}
        open={leaveAsk}
        hostChoice={manages && !guest}
        onClose={() => setLeaveAsk(false)}
        onLeave={() => {
          setLeaveAsk(false);
          onLeave();
        }}
        onEndForAll={() => {
          setLeaveAsk(false);
          // Leave only once the meeting really ended: on failure the host stays, sees the error and can try again.
          void call((tk) => api.endMeeting(tk, code)).then((ok) => ok && onLeave());
        }}
      />
    </>
  );
}
