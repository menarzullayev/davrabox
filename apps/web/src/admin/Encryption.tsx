import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { PageHead } from '../pages/PageHead';
import { settingsBack } from './settings-back';
import { t } from '../i18n';
import { LoadingState, Badge, Button, TextField } from '../ui';
import type { KmsView } from './client';
import { kmsErrorKey, kmsStatusKey, kmsStatusTone, rewrapAll, validateKmsForm, type KmsForm } from './byok-helpers';
import { formatTimestamp } from './helpers';
import { ConfirmDialog, ErrorBox, Modal, Status, tf, useAdmin } from './ui';

/** The connection form. The token lives only in this component's state; the dialog unmounts after saving, which discards it. */
function KmsDialog({ current, onClose, onSaved }: { current: KmsView | null; onClose: () => void; onSaved: () => void }) {
  const { client, lang } = useAdmin();
  const [f, setF] = useState<KmsForm>({
    addr: current?.addr ?? 'https://',
    token: '',
    keyName: current?.keyName ?? '',
    mount: current?.mount ?? 'transit',
    namespace: current?.namespace ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof KmsForm) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const bad = validateKmsForm(f);
    if (bad) {
      setErr(t(lang, bad));
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      await client.putKms({
        addr: f.addr.trim(),
        token: f.token,
        keyName: f.keyName.trim(),
        mount: f.mount.trim() || undefined,
        namespace: f.namespace.trim() || undefined,
      });
      onSaved();
    } catch (x) {
      setErr(t(lang, kmsErrorKey(x, 'put')));
      setBusy(false);
    }
  };
  return (
    <Modal title={t(lang, current ? 'admEncFormTitleEdit' : 'admEncFormTitleNew')} onClose={onClose} escape={!busy}>
      <form onSubmit={(e) => void submit(e)} className="form" data-testid="kms-form" autoComplete="off">
        <TextField label={t(lang, 'admEncAddr')} type="url" required maxLength={2048} autoComplete="off" spellCheck={false} value={f.addr} onChange={set('addr')} data-testid="kms-addr" />
        <TextField label={t(lang, 'admEncToken')} type="password" required maxLength={4096} autoComplete="new-password" spellCheck={false} value={f.token} onChange={set('token')} data-testid="kms-token" />
        <p className="muted">{t(lang, 'admEncTokenHint')}</p>
        <TextField label={t(lang, 'admEncKeyName')} required maxLength={64} autoComplete="off" spellCheck={false} value={f.keyName} onChange={set('keyName')} data-testid="kms-key" />
        <TextField label={t(lang, 'admEncMount')} maxLength={200} autoComplete="off" spellCheck={false} value={f.mount} onChange={set('mount')} />
        <TextField label={t(lang, 'admEncNamespace')} maxLength={128} autoComplete="off" spellCheck={false} value={f.namespace} onChange={set('namespace')} />
        <ErrorBox text={err} />
        <div className="modal-actions">
          <Button type="button" onClick={onClose} disabled={busy}>{t(lang, 'cancel')}</Button>
          <Button type="submit" variant="primary" loading={busy}>{t(lang, 'admEncSave')}</Button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * The re-wrap job lives outside the component: switching to another admin section unmounts this one, and the batches must
 * keep running and still be visible on return. The page asks before closing while it runs.
 */
type RewrapJob =
  | { phase: 'idle' }
  | { phase: 'running'; target: 'customer' | 'platform'; done: number }
  | { phase: 'done'; processed: number; failed: number; remaining: number }
  | { phase: 'error'; error: unknown };
let job: RewrapJob = { phase: 'idle' };
const listeners = new Set<() => void>();
const setJob = (j: RewrapJob) => {
  job = j;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const guardUnload = (e: BeforeUnloadEvent) => {
  e.preventDefault();
};
/** For tests: forget a finished job. */
export function resetRewrapJob() {
  setJob({ phase: 'idle' });
}

export function Encryption() {
  const { client, lang, report } = useAdmin();
  const [view, setView] = useState<KmsView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [remErr, setRemErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setErr(null);
    try {
      setView(await client.getKms());
    } catch (e) {
      report(e); // a 403 switches the console to the "no access" page
      setErr(t(lang, kmsErrorKey(e)));
    }
  }, [client, lang, report]);
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  const test = async () => {
    setBusy(true);
    setErr(null);
    setNotice('');
    try {
      const r = await client.testKms();
      setNotice(r.status === 'ok' ? t(lang, 'admEncTestOk') : tf(lang, 'admEncTestFailed', { status: t(lang, kmsStatusKey(r.status)) }));
      await load();
    } catch (e) {
      setErr(t(lang, kmsErrorKey(e)));
    } finally {
      setBusy(false);
    }
  };

  // Re-wrapping touches the key of every file and recording: it is confirmed first.
  const [rewrapAsk, setRewrapAsk] = useState<'customer' | 'platform' | null>(null);
  const current = useSyncExternalStore(subscribe, () => job);
  const rewrapping = current.phase === 'running';
  const rewrap = async (target: 'customer' | 'platform') => {
    setRewrapAsk(null);
    setErr(null);
    setNotice('');
    setJob({ phase: 'running', target, done: 0 });
    window.addEventListener('beforeunload', guardUnload);
    try {
      const r = await rewrapAll((b) => client.rewrapKms(b), target, (n) => setJob({ phase: 'running', target, done: n }));
      setJob({ phase: 'done', processed: r.processed, failed: r.failed, remaining: r.remaining });
    } catch (e) {
      setJob({ phase: 'error', error: e });
    } finally {
      window.removeEventListener('beforeunload', guardUnload);
      await load();
    }
  };
  const jobText =
    current.phase === 'running'
      ? tf(lang, 'admEncRewrapRunning', { done: current.done })
      : current.phase === 'done'
        ? tf(lang, 'admEncRewrapDone', { done: current.processed, failed: current.failed, remaining: current.remaining })
        : '';
  const jobErr = current.phase === 'error' ? t(lang, kmsErrorKey(current.error)) : null;

  const remove = async () => {
    setBusy(true);
    setRemErr(null);
    try {
      await client.removeKms();
      setRemoving(false);
      setNotice(t(lang, 'admEncRemoved'));
      await load();
    } catch (e) {
      setRemErr(t(lang, kmsErrorKey(e, 'remove')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="sec-encryption" data-testid="kms-section">
      <PageHead title={t(lang, 'admEncryption')} titleId="sec-encryption" back={settingsBack(lang)} lead={t(lang, 'admEncIntro')} />
      <Status text={notice || jobText} tone={notice ? 'success' : 'info'} />
      <ErrorBox text={err ?? jobErr} />
      {view === null && !err && <LoadingState label={t(lang, 'admEncLoading')} />}
      {view !== null && !view.configured && (
        <div className="int-block int-block--row">
          <p data-testid="kms-platform">{t(lang, 'admEncPlatform')}</p>
          <div className="toolbar">
            <Button type="button" variant="primary" onClick={() => setEditing(true)}>{t(lang, 'admEncConfigure')}</Button>
          </div>
        </div>
      )}
      {view !== null && view.configured && (
        <div className="int-block" data-testid="kms-status">
          <dl className="kv">
            <dt>{t(lang, 'admEncProvider')}</dt>
            <dd>{t(lang, 'admEncProviderVault')}</dd>
            <dt>{t(lang, 'admEncAddr')}</dt>
            <dd className="wrap-anywhere">{view.addr}</dd>
            <dt>{t(lang, 'admEncKeyId')}</dt>
            <dd><code className="code">{view.kekId}</code></dd>
            <dt>{t(lang, 'admEncStatus')}</dt>
            <dd><Badge tone={kmsStatusTone(view.status ?? 'unknown')} dot>{t(lang, kmsStatusKey(view.status ?? 'unknown'))}</Badge></dd>
            {view.checkedAt && (
              <>
                <dt>{t(lang, 'admEncChecked')}</dt>
                <dd>{formatTimestamp(view.checkedAt, lang)}</dd>
              </>
            )}
          </dl>
          <p className="enc-wrapped">
            {tf(lang, 'admEncWrapped', { files: view.wrapped?.files ?? 0, recordings: view.wrapped?.recordings ?? 0, photos: view.wrapped?.photos ?? 0 })}
            <span className="hint">{t(lang, 'admEncRewrapHint')}</span>
          </p>
          <div className="toolbar">
            <Button type="button" onClick={() => void test()} disabled={busy || rewrapping}>{t(lang, 'admEncTest')}</Button>
            <Button type="button" onClick={() => setRewrapAsk('customer')} disabled={busy || rewrapping}>{t(lang, 'admEncRewrapTo')}</Button>
            <Button type="button" onClick={() => setRewrapAsk('platform')} disabled={busy || rewrapping}>{t(lang, 'admEncRewrapBack')}</Button>
            <Button type="button" onClick={() => setEditing(true)} disabled={busy || rewrapping}>{t(lang, 'admEncReplace')}</Button>
            <Button type="button" variant="danger-ghost" onClick={() => { setRemErr(null); setRemoving(true); }} disabled={busy || rewrapping}>{t(lang, 'admEncRemove')}</Button>
          </div>
        </div>
      )}
      {editing && (
        <KmsDialog
          current={view?.configured ? view : null}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setNotice(t(lang, 'admEncSaved'));
            void load();
          }}
        />
      )}
      {rewrapAsk && (
        <ConfirmDialog
          title={t(lang, rewrapAsk === 'customer' ? 'admEncRewrapTo' : 'admEncRewrapBack')}
          message={tf(lang, 'admEncRewrapConfirm', { files: view?.wrapped?.files ?? 0, recordings: view?.wrapped?.recordings ?? 0 })}
          confirmLabel={t(lang, rewrapAsk === 'customer' ? 'admEncRewrapTo' : 'admEncRewrapBack')}
          busy={rewrapping}
          error={null}
          onConfirm={() => void rewrap(rewrapAsk)}
          onCancel={() => setRewrapAsk(null)}
        />
      )}
      {removing && (
        <ConfirmDialog
          title={t(lang, 'admEncRemove')}
          message={t(lang, 'admEncRemoveConfirm')}
          confirmLabel={t(lang, 'admEncRemove')}
          danger
          busy={busy}
          error={remErr}
          onConfirm={() => void remove()}
          onCancel={() => setRemoving(false)}
        />
      )}
    </section>
  );
}
