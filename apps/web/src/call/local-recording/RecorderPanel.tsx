import { t, type Lang } from '../../i18n';
import { Button, Dialog, IconPause, IconPlay } from '../../ui';
import { fmt } from '../announcer';
import { IconRecord } from '../RecordingBadge';
import { formatBytes, formatElapsed } from './pure';
import './local-recording.css';

export interface RecorderPanelProps {
  lang: Lang;
  state: 'recording' | 'paused' | 'stopping';
  elapsedMs: number;
  bytes: number;
  perHour: number;
  toDisk: boolean;
  fileName: string;
  memoryWarn: boolean;
  onPause(): void;
  onResume(): void;
  onStop(): void;
}

/**
 * This person's own recording, over the stage: a live dot, the recorded time (pauses excluded), the size so far with the
 * pace per hour, where the file goes, and Pause / Resume / Stop and save.
 */
export function RecorderPanel(p: RecorderPanelProps) {
  const { lang } = p;
  const paused = p.state === 'paused';
  const stopping = p.state === 'stopping';
  return (
    <section className="dv-lrec" aria-label={t(lang, 'lrPanel')} data-testid="lrec-panel" data-state={p.state}>
      <div className="dv-lrec__head">
        <span className="dv-lrec__dot" data-paused={paused ? '' : undefined} aria-hidden="true">
          <IconRecord size={14} />
        </span>
        <strong className="dv-lrec__state">{t(lang, paused ? 'lrPaused' : 'lrRecording')}</strong>
        <span className="dv-lrec__time dx-tabular" data-testid="lrec-time" role="timer">{formatElapsed(p.elapsedMs)}</span>
      </div>
      <p className="dv-lrec__meta dx-tabular" data-testid="lrec-size">
        {fmt(t(lang, 'lrSize'), { size: formatBytes(p.bytes), rate: formatBytes(p.perHour) })}
      </p>
      <p className="dv-lrec__meta" data-testid="lrec-where">{p.toDisk ? fmt(t(lang, 'lrToDisk'), { name: p.fileName }) : t(lang, 'lrInMemory')}</p>
      {p.memoryWarn ? <p className="dv-lrec__warn" role="alert" data-testid="lrec-memory-warn">{t(lang, 'lrMemoryWarn')}</p> : null}
      <div className="dv-lrec__actions">
        {paused ? (
          <Button size="sm" variant="secondary" icon={<IconPlay size={16} />} disabled={stopping} onClick={p.onResume} data-testid="lrec-resume">
            {t(lang, 'lrResume')}
          </Button>
        ) : (
          <Button size="sm" variant="secondary" icon={<IconPause size={16} />} disabled={stopping} onClick={p.onPause} data-testid="lrec-pause">
            {t(lang, 'lrPause')}
          </Button>
        )}
        <Button size="sm" variant="danger" loading={stopping} onClick={p.onStop} data-testid="lrec-stop">
          {t(lang, 'lrStopSave')}
        </Button>
      </div>
    </section>
  );
}

/** Asked before recording starts: where the file goes, that SamMeet keeps nothing, and that everyone will see it. */
export function StartRecordingDialog({ lang, open, toDisk, onClose, onStart }: { lang: Lang; open: boolean; toDisk: boolean; onClose(): void; onStart(): void }) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t(lang, 'lrDialogTitle')}
      closeLabel={t(lang, 'cancel')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} data-testid="lrec-cancel">{t(lang, 'cancel')}</Button>
          <Button variant="danger" icon={<IconRecord size={16} />} onClick={onStart} data-testid="rec-confirm">{t(lang, 'lrDialogStart')}</Button>
        </>
      }
    >
      <p>{t(lang, 'lrDialogBody')}</p>
      <p data-testid="lrec-dialog-where">{t(lang, toDisk ? 'lrDialogDisk' : 'lrDialogMemory')}</p>
    </Dialog>
  );
}
