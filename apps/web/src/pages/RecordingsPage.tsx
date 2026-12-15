import { useEffect, useState } from 'react';
import type { MyRecording } from '../api';
import type { Lang } from '../i18n';
import { dateTimeText } from '../profile/display';
import { Alert, Button, Dialog, IconDownload, IconMonitor, IconRecord, IconRefresh, IconTrash, Skeleton, useToast } from '../ui';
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
 * "Recordings". Since 2026-12-15 meetings are recorded in the recorder's browser and saved on their computer; the server keeps
 * none. This page explains that and lists only the recordings the server stored before (of the meetings the person manages),
 * to download or delete until retention removes them.
 */
export function RecordingsPage({ lang, api }: { lang: Lang; api: Pick<HomeApi, 'myRecordings' | 'downloadRecording' | 'deleteRecording'> }) {
  const toast = useToast();
  const [data, setData] = useState<{ enabled: boolean; items: MyRecording[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [askDelete, setAskDelete] = useState<MyRecording | null>(null);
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

  const remove = async (r: MyRecording) => {
    setAskDelete(null);
    setBusy(r.id);
    try {
      await api.deleteRecording(r.id);
      setData((d) => (d ? { ...d, items: d.items.filter((x) => x.id !== r.id) } : d));
      toast({ tone: 'success', title: tx(lang, 'rcDeleted') });
    } catch {
      toast({ tone: 'danger', title: tx(lang, 'rcDeleteFailed') });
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
      ) : data.items.length === 0 ? (
        // Recordings live on the recorder's computer: say so as the page's state, not as an empty list that looks broken.
        <section className="lb-state" data-testid="rc-local" aria-labelledby="rc-local-h">
          <span className="lb-state__icon" aria-hidden="true"><IconMonitor size={28} /></span>
          <h2 className="lb-state__title" id="rc-local-h">{tx(lang, 'rcLocalTitle')}</h2>
          <p className="lb-state__text">{tx(lang, 'rcLocal')}</p>
          <p className="lb-state__text">{tx(lang, 'rcHowTitle')}</p>
          {how}
        </section>
      ) : (
        <div className="pg-stack">
          <div data-testid="rc-legacy">
            <Alert tone="info">{tx(lang, 'rcLocal')} {tx(lang, 'rcLegacyNote')}</Alert>
          </div>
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
                    <Button variant="danger-ghost" size="sm" icon={<IconTrash size={16} />} disabled={!data.enabled || busy === r.id} data-testid="rc-delete" onClick={() => setAskDelete(r)}>
                      {tx(lang, 'rcDelete')}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <Dialog
        open={askDelete !== null}
        onClose={() => setAskDelete(null)}
        title={tx(lang, 'rcDeleteTitle')}
        closeLabel={tx(lang, 'cancel')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setAskDelete(null)}>{tx(lang, 'cancel')}</Button>
            <Button variant="danger" icon={<IconTrash size={16} />} data-testid="rc-delete-confirm" onClick={() => askDelete && void remove(askDelete)}>
              {tx(lang, 'rcDelete')}
            </Button>
          </>
        }
      >
        <p>{tx(lang, 'rcDeleteBody')}</p>
        {askDelete ? <p><strong>{askDelete.title}</strong> · {when(lang, askDelete.startedAt)}</p> : null}
      </Dialog>
    </main>
  );
}
