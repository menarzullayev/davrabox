import { t, type Lang } from '../i18n';
import { Alert, Button } from '../ui';
import { fmt } from './announcer';
import type { ActivityApi } from './activity/useActivity';
import { isLive } from './local-recording/pure';
import { RecorderPanel } from './local-recording/RecorderPanel';
import type { LocalRecording } from './local-recording/useLocalRecording';
import type { PanelId } from './types';

export interface CallNoticesProps {
  lang: Lang;
  audioBlocked: boolean;
  onAudioTap(): void;
  notice: string | null;
  onDismissNotice(): void;
  mutedTalk: boolean;
  onHideMutedTalk(): void;
  /** The host asked this person to unmute (shown only while they are still muted). */
  askUnmute: boolean;
  mic: boolean;
  onDismissAsk(): void;
  onUnmute(): void;
  localRec: LocalRecording;
  activity: ActivityApi;
  panel: PanelId;
  onOpenPolls(): void;
}

/** The notices floating over the stage, in their fixed order: sound blocked, a message, "you are muted", the host's request, the recorder, a new poll. */
export function CallNotices(p: CallNoticesProps) {
  const { lang, localRec, activity } = p;
  const dismiss = t(lang, 'uiDismiss');
  return (
    <>
      {p.audioBlocked ? (
        <Alert tone="info" className="dv-notice">
          <Button variant="primary" size="sm" onClick={p.onAudioTap} data-testid="audio-tap">{t(lang, 'audioTap')}</Button>
        </Alert>
      ) : null}
      {p.notice ? <Alert tone="info" className="dv-notice" onDismiss={p.onDismissNotice} dismissLabel={dismiss}>{p.notice}</Alert> : null}
      {p.mutedTalk ? (
        <Alert tone="info" className="dv-notice" onDismiss={p.onHideMutedTalk} dismissLabel={dismiss}>
          <span data-testid="muted-talk">{t(lang, 'clYouAreMuted')}</span>
        </Alert>
      ) : null}
      {p.askUnmute && !p.mic ? (
        <Alert tone="info" className="dv-notice dv-share-note" onDismiss={p.onDismissAsk} dismissLabel={dismiss}>
          <span data-testid="ask-unmute">{t(lang, 'nAskUnmute')}</span>
          <Button size="sm" variant="primary" data-testid="ask-unmute-yes" onClick={p.onUnmute}>{t(lang, 'nUnmuteNow')}</Button>
        </Alert>
      ) : null}
      {localRec.cutOff ? (
        <Alert tone="warning" className="dv-notice dv-share-note" onDismiss={localRec.dismissCutOff} dismissLabel={dismiss}>
          <span data-testid="lrec-cut-off">{t(lang, 'lrCutOff')}</span>
          <Button size="sm" variant="primary" onClick={() => void localRec.start()}>{t(lang, 'lrCutOffGo')}</Button>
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
      {activity.lastPoll && p.panel !== 'polls' ? (
        <Alert tone="info" className="dv-notice" onDismiss={activity.clearLastPoll} dismissLabel={dismiss}>
          <span data-testid="poll-notice">{fmt(t(lang, 'annPoll'), { q: activity.lastPoll.q })}</span>{' '}
          <Button size="sm" variant="primary" data-testid="poll-notice-open" onClick={p.onOpenPolls}>
            {t(lang, 'pollVote')}
          </Button>
        </Alert>
      ) : null}
    </>
  );
}
