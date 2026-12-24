import { useState, type FormEvent } from 'react';
import { ApiError } from '../api';
import { saveBlob } from '../admin/download';
import type { Lang } from '../i18n';
import { t } from '../i18n';
import { tx } from '../home/text';
import { Alert, Button, Card, Dialog, IconDownload, IconTrash, TextField, useToast } from '../ui';
import type { ProfileApi } from './profileApi';

/** The person's own rights the privacy page promises: a copy of everything kept about them, and erasing the account. */
export function MyDataCard({ lang, api, account, onErased }: { lang: Lang; api: Pick<ProfileApi, 'exportMe' | 'eraseMe'>; /** What has to be typed to erase: the account's email. */ account: string; onErased(): void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<'export' | 'erase' | null>(null);
  const [asking, setAsking] = useState(false);
  const [typed, setTyped] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const matches = typed.trim() !== '' && (account === '' || typed.trim().toLowerCase() === account.trim().toLowerCase());

  const download = async () => {
    setBusy('export');
    try {
      saveBlob(await api.exportMe(), `sammeet-${new Date().toISOString().slice(0, 10)}.json`);
    } catch (e) {
      toast({ tone: 'danger', title: tx(lang, e instanceof ApiError && e.status === 429 ? 'pfDataLater' : 'pfDataFailed') });
    } finally {
      setBusy(null);
    }
  };
  const close = () => {
    if (busy) return;
    setAsking(false);
    setTyped('');
    setErr(null);
  };
  const erase = async (e: FormEvent) => {
    e.preventDefault();
    if (!matches || busy) return;
    setBusy('erase');
    setErr(null);
    try {
      await api.eraseMe(typed.trim());
      onErased();
    } catch (x) {
      const status = x instanceof ApiError ? x.status : 0;
      setErr(tx(lang, status === 409 ? 'pfEraseBlocked' : status === 400 ? 'pfEraseMismatch' : status === 429 ? 'pfDataLater' : 'pfEraseFailed'));
      setBusy(null);
    }
  };

  return (
    <Card as="section" className="st-card" aria-labelledby="pf-data-h" data-testid="pf-data">
      <h2 className="hm-card__title" id="pf-data-h">{tx(lang, 'pfData')}</h2>
      <p className="pg-item__meta">{tx(lang, 'pfDataHint')}</p>
      <div className="pg-actions">
        <Button variant="secondary" size="sm" icon={<IconDownload size={16} />} loading={busy === 'export'} onClick={() => void download()} data-testid="pf-data-export">
          {tx(lang, 'pfDataExport')}
        </Button>
        <Button variant="danger-ghost" size="sm" icon={<IconTrash size={16} />} onClick={() => setAsking(true)} data-testid="pf-data-erase">
          {tx(lang, 'pfErase')}
        </Button>
      </div>
      <Dialog
        open={asking}
        onClose={close}
        closeLabel={t(lang, 'uiClose')}
        title={tx(lang, 'pfEraseTitle')}
        footer={
          <>
            <Button variant="secondary" disabled={busy !== null} onClick={close}>{t(lang, 'cancel')}</Button>
            <Button variant="danger" type="submit" form="pf-erase-form" loading={busy === 'erase'} disabled={!matches} data-testid="pf-data-erase-confirm">{tx(lang, 'pfErase')}</Button>
          </>
        }
      >
        <form id="pf-erase-form" className="pf-form" onSubmit={(e) => void erase(e)}>
          <p className="hm-new__lead">{tx(lang, 'pfEraseBody')}</p>
          <TextField label={account ? tx(lang, 'pfEraseType', { email: account }) : tx(lang, 'pfEraseTypeLogin')} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} maxLength={320} data-testid="pf-erase-type" />
          {err ? <Alert tone="danger">{err}</Alert> : null}
        </form>
      </Dialog>
    </Card>
  );
}
