import { useEffect, useState } from 'react';
import { deleteLeftover, leftoverFile, leftovers, type Leftover } from '../call/local-recording/journal';
import { saveBlob } from '../call/download';
import { formatTimestamp } from '../admin/helpers';
import { t, type Lang } from '../i18n';
import { Alert, Button, Dialog } from '../ui';
import { tx } from './text';

const size = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1024 ** 2))} MB`);

/** Recordings of this account that a crash or a power cut stopped before they were saved (local-recording/journal.ts). */
export function RecordingLeftovers({ lang, account }: { lang: Lang; account: string }) {
  const [list, setList] = useState<Leftover[]>([]);
  const [sure, setSure] = useState<Leftover | null>(null);
  useEffect(() => {
    let on = true;
    leftovers(account).then((l) => on && setList(l), () => undefined);
    return () => {
      on = false;
    };
  }, [account]);
  const remove = async (l: Leftover) => {
    await deleteLeftover(l.id).catch(() => undefined);
    setList((x) => x.filter((i) => i.id !== l.id));
    setSure(null);
  };
  return (
    <>
      {list.map((l) => (
        <div key={l.id} data-testid="recording-left">
          <Alert tone="warning" title={t(lang, 'lrLeftTitle')} className="hm-error">
            <span className="hm-verify">
              <span>{tx(lang, 'lrLeftBody', { name: l.name, when: formatTimestamp(new Date(l.startedAt).toISOString(), lang), size: size(l.bytes) })}</span>
              {/* The copy stays after saving: whether the browser finished the download is not known here. */}
              <Button variant="highlight" size="sm" onClick={() => void leftoverFile(l).then((b) => saveBlob(b, l.name), () => undefined)}>
                {t(lang, 'lrLeftSave')}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setSure(l)}>
                {t(lang, 'lrLeftDelete')}
              </Button>
            </span>
          </Alert>
        </div>
      ))}
      <Dialog
        open={sure !== null}
        onClose={() => setSure(null)}
        closeLabel={t(lang, 'uiClose')}
        title={t(lang, 'lrLeftDelete')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setSure(null)}>
              {t(lang, 'cancel')}
            </Button>
            <Button variant="danger" onClick={() => sure && void remove(sure)}>
              {t(lang, 'lrLeftDelete')}
            </Button>
          </>
        }
      >
        <p>{t(lang, 'lrLeftSure')}</p>
      </Dialog>
    </>
  );
}
