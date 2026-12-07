import { useEffect, useState } from 'react';
import type { MyRecording } from '../api';
import type { Lang } from '../i18n';
import { dateTimeText } from '../profile/display';
import { Alert, Button, IconDownload, IconLock, IconRecord, IconRefresh, Skeleton, useToast } from '../ui';
import { LibraryHead } from './LibraryHead';
import type { HomeApi } from '../home/homeApi';
import { formatCode } from '../home/logic';
import { tx } from '../home/text';
import { fileBase, saveBlob } from '../call/download';

/** Whole minutes between start and end, when the recording has an end. */
export function recordingMinutes(r: Pick<MyRecording, 'startedAt' | 'endedAt'>): number | null {
  if (!r.endedAt) return null;
  const ms = Date.parse(r.endedAt) - Date.parse(r.startedAt);
  return Number.isFinite(ms) && ms > 0 ? Math.max(1, Math.round(ms / 60_000)) : null;
}

/** Date and time in the person's chosen zone and formats (profile). */
function when(lang: Lang, iso: string): string {
  return dateTimeText(new Date(iso), lang);
}

/**
 * "Recordings" (owner decision 1): finished recordings of the meetings the person manages. While recording is switched off
 * on the server the page says so plainly (no empty list that looks broken, nothing invented).
 */
export function RecordingsPage({ lang, api }: { lang: Lang; api: Pick<HomeApi, 'myRecordings' | 'downloadRecording'> }) {
  const toast = useToast();
  const [data, setData] = useState<{ enabled: boolean; items: MyRecording[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    api.myRecordings().then(
      (r) => live && setData(r),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [api, attempt]);

  const download = async (r: MyRecording) => {
    setBusy(r.id);
    try {
      saveBlob(await api.downloadRecording(r.id), `${fileBase(r.title, 'recording')}-${r.startedAt.slice(0, 10)}.mp4`);
    } catch {
      toast({ tone: 'danger', title: tx(lang, 'rcDownloadFailed') });
    } finally {
      setBusy(null);
    }
  };

  const how = (
    <ol className="lb-how" aria-label={tx(lang, 'rcHowTitle')}>
      {(['rcHow1', 'rcHow2', 'rcHow3'] as const).map((k, i) => (
        <li key={k}>
          <span className="lb-how__n" aria-hidden="true">{i + 1}</span>
          <span>{tx(lang, k)}</span>
        </li>
      ))}
    </ol>
  );
  return (
    <main id="hm-main" className="home hm-main" tabIndex={-1} data-testid="recordings-page">
      <LibraryHead lang={lang} tab="recordings" />
      {failed ? (
        <div className="lb-state" role="alert">
          <Alert tone="danger">{tx(lang, 'rcLoadFailed')}</Alert>
          <Button variant="secondary" icon={<IconRefresh size={16} />} onClick={() => setAttempt((n) => n + 1)}>
            {tx(lang, 'hRetry')}
          </Button>
        </div>
      ) : !data ? (
        <div className="lb-grid" aria-busy="true">
          <Skeleton height="9rem" />
          <Skeleton height="9rem" />
          <Skeleton height="9rem" />
        </div>
      ) : !data.enabled && data.items.length === 0 ? (
        // Switched off on the server: say so as the page's state, not as a lone banner over an empty page.
        <section className="lb-state" data-testid="rc-off" aria-labelledby="rc-off-h">
          <span className="lb-state__icon" aria-hidden="true"><IconLock size={28} /></span>
          <h2 className="lb-state__title" id="rc-off-h">{tx(lang, 'rcOffTitle')}</h2>
          <p className="lb-state__text">{tx(lang, 'rcOff')}</p>
        </section>
      ) : data.items.length === 0 ? (
        <section className="lb-state" data-testid="rc-empty" aria-labelledby="rc-empty-h">
          <span className="lb-state__icon" aria-hidden="true"><IconRecord size={28} /></span>
          <h2 className="lb-state__title" id="rc-empty-h">{tx(lang, 'rcEmpty')}</h2>
          <p className="lb-state__text">{tx(lang, 'rcHowTitle')}</p>
          {how}
        </section>
      ) : (
        <div className="pg-stack">
          {!data.enabled ? (
            <div data-testid="rc-off">
              <Alert tone="info">{tx(lang, 'rcOff')}</Alert>
            </div>
          ) : null}
          <ul className="lb-grid">
            {data.items.map((r) => {
              const mins = recordingMinutes(r);
              return (
                <li key={r.id} className="lb-card" data-testid="rc-item">
                  <div className="lb-card__thumb" aria-hidden="true">
                    <IconRecord size={28} />
                    {mins ? <span className="lb-card__badge dx-tabular">{tx(lang, 'rcMinutes', { n: mins })}</span> : null}
                  </div>
                  <div className="lb-card__body">
                    <p className="lb-card__title" title={r.title}>{r.title}</p>
                    <p className="lb-card__meta">
                      <span>{when(lang, r.startedAt)}</span>
                      {r.sizeBytes ? <span>{tx(lang, 'rcSize', { n: Math.max(1, Math.round(r.sizeBytes / 1_048_576)) })}</span> : null}
                    </p>
                    <p className="lb-card__meta code dx-tabular">{formatCode(r.meetingCode)}</p>
                  </div>
                  <div className="lb-card__actions">
                    <Button variant="secondary" size="sm" icon={<IconDownload size={16} />} loading={busy === r.id} disabled={!data.enabled} data-testid="rc-download" onClick={() => void download(r)}>
                      {tx(lang, 'rcDownload')}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </main>
  );
}
