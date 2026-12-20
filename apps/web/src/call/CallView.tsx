import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { t, type Lang } from '../i18n';
import type { Reaction } from '../signals';
import { Alert, Button, ConnectingRing } from '../ui';
// ui.css first: call.css overrides some .dx-btn values with equal specificity, so it must come later in the bundle.
import '../ui/ui.css';
import './call.css';
import './features.css';
import { ControlBar, type ActivitiesControl, type GuestsControl } from './ControlBar';
import { LiveRegion, useCallAnnouncements } from './LiveRegion';
import { hintKey, pickFeatured, type FallbackReason, type LayoutMode } from './layout';
import { ChatPanel, PeoplePanel, RequestsTray, type ChatPanelProps } from './Panels';
import { RecordingLive } from './RecordingBadge';
import { Stage } from './Stage';
import type { DevicesControl } from './DeviceBlock';
import { ReadyCard, type InviteInfo } from './InviteBlock';
import { TopBar, type E2eeState } from './TopBar';
import { useCallShortcuts } from './shortcuts';
import { LiveContext } from './useLive';
import type { ParticipantLive } from './session/live';
import type { Store } from './session/store';
import type { JoinRequestView, ManageActions, PanelId, ParticipantView, Quality, RecordingView, Role } from './types';

export interface CallViewProps {
  lang: Lang;
  title: string;
  /** Meeting timer data from the join answer (optional: tests and the lab omit it). */
  clock?: { startedAt?: string; endsAt?: string };
  /** False until the room is connected: the stage shows the connecting ring. */
  connected: boolean;
  /** The first connection failed: Retry and Leave are offered instead of the ring. */
  connectFailed?: boolean;
  onRetryConnect?: () => void;
  reconnecting: boolean;
  quality: Quality;
  error: string | null;
  onDismissError(): void;
  /** The error needs the person's action (a wrong encryption key): it stays until closed instead of fading after a few seconds. */
  errorPersistent?: boolean;

  /** Local participant first, then the others in join order (this order is what keeps the ring stable). */
  participants: ParticipantView[];
  /** Last person who spoke. */
  speakerId: string | null;
  /** Participant whose screen is shared, if any. */
  sharer: ParticipantView | null;
  renderMedia: (kind: 'camera' | 'share', p: ParticipantView) => ReactNode;
  /**
   * Where a tile finds its person's speaking, mute, camera and connection state. With it the views need not carry (or change
   * for) those fields, and one person speaking re-renders one tile; without it (the lab, plain tests) the view's own fields are used.
   */
  live?: (id: string) => Store<ParticipantLive>;

  role: Role;
  manage: ManageActions | null;
  locked: boolean;
  onLock?(): void;
  requests: JoinRequestView[];
  onDecide(id: string, admit: boolean): void;

  mic: boolean;
  cam: boolean;
  sharing: boolean;
  canShare: boolean;
  /** See ControlBar: the host side took these rights away (a padlock and an explanation instead of a silent refusal). */
  micLocked?: boolean;
  shareLocked?: boolean;
  /** What the browser is sharing (from the track settings): the whole screen gets a notifications warning. */
  shareSurface?: string | null;
  /** Re-opens the picker limited to a window or tab (from the whole-screen warning). */
  onShareInstead?(): void;
  handUp: boolean;
  noiseOn: boolean | null;
  blurOn: boolean;
  relay: boolean;
  onMic(): void;
  onCam(): void;
  onShare(): void;
  onHand(): void;
  onReact(e: Reaction): void;
  onNoise(): void;
  onBlur(): void;
  onMoreOpen(): void;
  onLeave(): void;

  panel: PanelId;
  onPanel(id: PanelId): void;
  unread: number;
  chat: Omit<ChatPanelProps, 'lang' | 'onClose' | 'others'>;

  layout: LayoutMode;
  onLayout(m: LayoutMode): void;

  /** Recording consent state (every participant) and the host's controls. Absent in the lab and older tests. */
  recording?: RecordingView;
  guests?: GuestsControl;
  invite?: InviteInfo;
  devices?: DevicesControl;
  /** End-to-end encrypted meeting: a persistent badge; `on` turns true once the encryption is confirmed active. */
  e2ee?: E2eeState;

  /** Host spotlight (everyone's stage) and this person's own pin. */
  spotlightId?: string | null;
  pinnedId?: string | null;
  onPin?(id: string): void;
  /** Rename oneself (host setting "participants may rename"; always for the host side). */
  onRenameSelf?(): void;
  /** Camera effects: the background chooser and low-light correction. */
  onBackground?(): void;
  lowLightOn?: boolean;
  onLowLight?(): void;
  pip?: { active: boolean; onToggle(): void };
  /** Polls, Q&A, whiteboard: the toggles' badges and the open panel itself (rendered by the caller). */
  activities?: ActivitiesControl;
  activityPanel?: ReactNode;
  /** Extra notices over the stage (a new poll, for example). */
  notices?: ReactNode;
  /** The host turned reactions off for this person, or the chat (see ControlBar): shown up front, not after a click. */
  reactionsOff?: boolean;
  chatOff?: boolean;
}

/** How long a passing error stays on the stage before it clears itself (it can be closed sooner). */
export const ERROR_MS = 8000;

/** The whole call screen as a pure function of its props: no LiveKit, no network. Call.tsx and the lab feed it. */
export function CallView(p: CallViewProps) {
  const { lang } = p;
  const [resolved, setResolved] = useState<{ mode: LayoutMode; reason: FallbackReason; overflow: number }>({ mode: p.layout, reason: null, overflow: 0 });
  const [dismissed, setDismissed] = useState<FallbackReason>(null);
  const onResolved = useCallback((r: { mode: LayoutMode; reason: FallbackReason; overflow: number }) => {
    setResolved(r);
    if (r.reason === null) setDismissed(null);
  }, []);

  const ids = useMemo(() => p.participants.map((x) => x.id), [p.participants]);
  const featuredId = pickFeatured(ids, { sharerId: p.sharer?.id, speakerId: p.speakerId, spotlightId: p.spotlightId, pinnedId: p.pinnedId });
  const others = useMemo(() => p.participants.filter((x) => !x.local).map((x) => ({ id: x.id, name: x.name || x.id })), [p.participants]);
  const live = useCallAnnouncements({ lang, participants: p.participants, featuredId, sharer: p.sharer, waiting: p.requests.length, lastLine: p.chat.lines[p.chat.lines.length - 1] });

  const closePanel = useCallback(() => {
    const was = p.panel;
    p.onPanel(null);
    if (was) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-testid=${was}-toggle]`)?.focus());
  }, [p]);

  const showHint = resolved.reason !== null && dismissed !== resolved.reason && p.layout === 'davra';
  // "Your meeting has started" with the invite, while this person is alone in the connected room (closed for good once closed).
  const [readyClosed, setReadyClosed] = useState(false);
  const showReady = Boolean(p.invite) && p.connected && p.participants.length <= 1 && !readyClosed;

  // M and V switch the microphone and the camera once the room is connected (never while typing).
  useCallShortcuts(p.connected, { mic: p.onMic, cam: p.onCam });

  // Errors are passing notices: each one clears itself after a few seconds unless it needs the person's action.
  const { error, errorPersistent, onDismissError } = p;
  useEffect(() => {
    if (!error || errorPersistent) return undefined;
    const id = setTimeout(onDismissError, ERROR_MS);
    return () => clearTimeout(id);
    // The callback may be a new function on every render; the timer belongs to the error text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error, errorPersistent]);

  return (
    <LiveContext.Provider value={p.live ?? null}>
    <div className="call dv-call" data-panel={p.panel ?? 'none'}>
      <TopBar lang={lang} title={p.title} count={p.participants.length} role={p.role} locked={p.locked} onLock={p.onLock} quality={p.reconnecting ? 'lost' : p.quality} recording={p.recording?.on} recordingBy={p.recording?.by} e2ee={p.e2ee} clock={p.clock} />
      <div className={`stage dv-main${p.panel ? ' with-chat' : ''}`}>
        <main className="dv-stagewrap" aria-label={t(lang, 'clStage')}>
          {showHint ? (
            // Its own row above the stage, so it can never sit on a tile (critic D-10).
            <div className="dv-hintbar">
              <Alert tone="info" className="dv-notice" onDismiss={() => setDismissed(resolved.reason)} dismissLabel={t(lang, 'uiDismiss')}>
                {t(lang, hintKey(resolved.reason))}
              </Alert>
            </div>
          ) : null}
          {showReady && p.invite ? <ReadyCard lang={lang} invite={p.invite} onClose={() => setReadyClosed(true)} /> : null}
          <div className="dv-stagebox">
          <Stage
            lang={lang}
            requested={p.layout}
            participants={p.participants}
            featuredId={featuredId}
            sharer={p.sharer}
            renderMedia={p.renderMedia}
            manage={p.manage}
            onPin={p.onPin}
            onResolved={onResolved}
          />
          {!p.connected ? (
            <div className="dv-connecting">
              {p.connectFailed ? (
                <div className="dv-connect-failed" role="alert">
                  <p>{t(lang, 'clConnectFailed')}</p>
                  <div className="dv-connect-failed__actions">
                    <Button variant="primary" onClick={p.onRetryConnect} data-testid="connect-retry">{t(lang, 'clRetry')}</Button>
                    <Button variant="secondary" onClick={p.onLeave}>{t(lang, 'leave')}</Button>
                  </div>
                </div>
              ) : (
                <ConnectingRing label={t(lang, 'uiConnecting')} />
              )}
            </div>
          ) : null}
          {/* Notices and the waiting-room requests share one floating row: side by side when the stage is wide enough, one
              under the other when not, so the requests card can never sit on an error or its Dismiss button. */}
          <div className="dv-overlays">
          <div className="dv-notices">
            {p.error ? (
              <Alert tone="danger" className="error dv-notice" onDismiss={p.onDismissError} dismissLabel={t(lang, 'uiDismiss')}>
                {p.error}
              </Alert>
            ) : null}
            {p.reconnecting ? <Alert tone="warning" className="dv-notice">{t(lang, 'clReconnecting')}</Alert> : null}
            {p.sharing && p.shareSurface === 'monitor' ? (
              <Alert tone="warning" className="dv-notice dv-share-note">
                <span data-testid="share-monitor-warning">{t(lang, 'shMonitorWarn')}</span>
                <span className="dv-share-note__actions">
                  {p.onShareInstead ? <Button size="sm" variant="primary" onClick={p.onShareInstead} data-testid="share-instead">{t(lang, 'shSwitch')}</Button> : null}
                  <Button size="sm" variant="danger" onClick={p.onShare} data-testid="share-stop">{t(lang, 'shStop')}</Button>
                </span>
              </Alert>
            ) : p.sharing ? (
              <Alert tone="info" className="dv-notice dv-share-note">
                <span data-testid="share-note">{t(lang, 'clYouShare')}</span>
                <span className="dv-share-note__actions">
                  <Button size="sm" variant="danger" onClick={p.onShare} data-testid="share-stop">{t(lang, 'shStop')}</Button>
                </span>
              </Alert>
            ) : null}
            {p.notices}
          </div>
          {p.manage && p.panel !== 'people' ? <RequestsTray lang={lang} requests={p.requests} onDecide={p.onDecide} /> : null}
          </div>
          </div>
        </main>
        {p.panel === 'chat' ? <ChatPanel lang={lang} {...p.chat} blocked={p.chat.blocked ?? (p.connected ? undefined : t(lang, 'uiConnecting'))} others={others} onClose={closePanel} /> : null}
        {p.panel === 'people' ? <PeoplePanel lang={lang} participants={p.participants} invite={p.invite} manage={p.manage} onPin={p.onPin} onRenameSelf={p.onRenameSelf} requests={p.manage ? p.requests : []} onDecide={p.onDecide} onClose={closePanel} /> : null}
        {p.panel === 'polls' || p.panel === 'qa' || p.panel === 'board' ? p.activityPanel : null}
      </div>
      <ControlBar
        lang={lang}
        mic={p.mic}
        cam={p.cam}
        sharing={p.sharing}
        canShare={p.canShare}
        micLocked={p.micLocked}
        shareLocked={p.shareLocked}
        handUp={p.handUp}
        panel={p.panel}
        unread={p.unread}
        waiting={p.manage ? p.requests.length : 0}
        layout={p.layout}
        fallback={resolved.reason}
        noiseOn={p.noiseOn}
        blurOn={p.blurOn}
        relay={p.relay}
        onMic={p.onMic}
        onCam={p.onCam}
        onShare={p.onShare}
        onHand={p.onHand}
        onReact={p.onReact}
        onPanel={p.onPanel}
        onLayout={p.onLayout}
        onNoise={p.onNoise}
        onBlur={p.onBlur}
        onMoreOpen={p.onMoreOpen}
        onLeave={p.onLeave}
        recording={p.recording}
        guests={p.guests}
        invite={p.invite}
        devices={p.devices}
        onBackground={p.onBackground}
        lowLightOn={p.lowLightOn}
        onLowLight={p.onLowLight}
        pip={p.pip}
        activities={p.activities}
        connecting={!p.connected}
        reactionsOff={p.reactionsOff}
        chatOff={p.chatOff}
      />
      <LiveRegion text={live} />
      <RecordingLive lang={lang} on={!!p.recording?.on} />
    </div>
    </LiveContext.Provider>
  );
}

