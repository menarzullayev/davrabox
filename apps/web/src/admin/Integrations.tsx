import { useCallback, useEffect, useRef, useState } from 'react';
import { PageHead } from '../pages/PageHead';
import { settingsBack } from './settings-back';
import { t, type Lang } from '../i18n';
import { EmptyState, LoadingState, Alert, Badge, Button, TextField, Checkbox, Select, IconTrash } from '../ui';
import { RowMenu } from '../attendance/RowMenu';
import type { ApiKeyItem, DeliveryItem, WebhookItem } from './client';
import { formatTimestamp, mergePage, type PagedState } from './helpers';
import {
  API_KEY_SCOPES,
  WEBHOOK_EVENTS,
  deliveryStatusKey,
  eventLabelKey,
  integrationErrorKey,
  scopeLabelKey,
  toggleOrdered,
  validateHookForm,
  validateKeyForm,
  type ApiKeyScope,
  type DeliveryStatus,
  type WebhookEvent,
} from './integrations-helpers';
import { ConfirmDialog, ErrorBox, Modal, Status, TableWrap, tf, useAdmin } from './ui';

/** Shows a secret once. It lives only in the parent's state while this dialog is mounted: never stored, never re-fetched. */
function SecretDialog({ title, secret, onDone }: { title: string; secret: string; onDone: () => void }) {
  const { lang } = useAdmin();
  const [copied, setCopied] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
    } catch {
      field.current?.focus(); // Clipboard API unavailable: select the text so Ctrl+C works
      field.current?.select();
    }
  };
  return (
    <Modal title={title} onClose={onDone} escape={copied}>
      <Alert tone="warning">{t(lang, 'admIntSecretWarn')}</Alert>
      <div className="row">
        <input ref={field} readOnly aria-label={title} data-testid="int-secret" value={secret} className="code pw" autoComplete="off" spellCheck={false} onFocus={(e) => e.currentTarget.select()} />
        <Button type="button" onClick={() => void copy()}>{t(lang, 'admIntSecretCopy')}</Button>
      </div>
      <Status text={copied ? t(lang, 'admCopied') : ''} />
      <div className="modal-actions">
        <Button type="button" variant="primary" onClick={onDone}>{t(lang, 'admIntSecretDone')}</Button>
      </div>
    </Modal>
  );
}

function Checkboxes<T extends string>({ legend, all, value, label, onChange }: { legend: string; all: readonly T[]; value: readonly T[]; label: (v: T) => string; onChange: (v: T[]) => void }) {
  return (
    <fieldset className="checks">
      <legend>{legend}</legend>
      {all.map((v) => (
        <label key={v} className="check">
          <input type="checkbox" checked={value.includes(v)} onChange={() => onChange(toggleOrdered(value, v, all))} />
          {label(v)}
        </label>
      ))}
    </fieldset>
  );
}

// ---- API keys -------------------------------------------------------------------------------------------------------

function CreateKeyDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (k: ApiKeyItem, secret: string) => void }) {
  const { client, lang } = useAdmin();
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<ApiKeyScope[]>(['meetings:read']);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const bad = validateKeyForm({ name, scopes });
    if (bad) {
      setErr(t(lang, bad));
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const { secret, ...item } = await client.createApiKey({ name: name.trim(), scopes });
      onCreated(item, secret);
    } catch (x) {
      setErr(t(lang, integrationErrorKey(x, 'key')));
      setBusy(false);
    }
  };
  return (
    <Modal title={t(lang, 'admIntKeyCreate')} onClose={onClose} escape={!busy}>
      <form onSubmit={(e) => void submit(e)} className="form">
        <TextField label={t(lang, 'admIntKeyName')} required maxLength={80} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
        <Checkboxes legend={t(lang, 'admIntKeyScopes')} all={API_KEY_SCOPES} value={scopes} label={(s) => t(lang, scopeLabelKey(s))} onChange={setScopes} />
        <ErrorBox text={err} />
        <div className="modal-actions">
          <Button type="button" onClick={onClose} disabled={busy}>{t(lang, 'cancel')}</Button>
          <Button type="submit" variant="primary" loading={busy}>{t(lang, 'create')}</Button>
        </div>
      </form>
    </Modal>
  );
}

function ApiKeys() {
  const { client, lang, report } = useAdmin();
  const [items, setItems] = useState<ApiKeyItem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ApiKeyItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [revErr, setRevErr] = useState<string | null>(null);
  // Revoked keys stay for the record but are folded away, so the working ones are not lost among them.
  const [showRevoked, setShowRevoked] = useState(false);
  const active = (items ?? []).filter((k) => !k.revokedAt);
  const revoked = (items ?? []).filter((k) => k.revokedAt);
  const rows = showRevoked ? [...active, ...revoked] : active;

  const load = useCallback(async () => {
    setErr(null);
    try {
      setItems(await client.listApiKeys());
    } catch (e) {
      setErr(t(lang, report(e)));
    }
  }, [client, lang, report]);
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  const revoke = async () => {
    if (!revoking) return;
    setBusy(true);
    setRevErr(null);
    try {
      await client.revokeApiKey(revoking.id);
      setNotice(tf(lang, 'admIntKeyRevokedMsg', { name: revoking.name }));
      setRevoking(null);
      await load();
    } catch (x) {
      setRevErr(t(lang, report(x)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="sec-int-keys" className="int-block">
      {/* Title and the block's main action share one line. */}
      <div className="sec-head">
        <h3 id="sec-int-keys" className="sub-title">{t(lang, 'admIntKeysTitle')}</h3>
        <div className="toolbar">
          <Button type="button" variant="primary" onClick={() => setCreating(true)}>{t(lang, 'admIntKeyCreate')}</Button>
        </div>
      </div>
      <p className="muted sec-lead">{t(lang, 'admIntKeysHint')}</p>
      <Status text={notice} />
      <ErrorBox text={err} />
      {items === null && !err && <LoadingState label={t(lang, 'admLoading')} />}
      {items !== null && active.length === 0 && <EmptyState compact title={t(lang, 'admIntKeyNoItems')} />}
      {rows.length > 0 && (
        <TableWrap label={t(lang, 'admTableScroll')}>
          <table className="data" data-testid="int-keys">
            <thead>
              <tr>
                <th scope="col">{t(lang, 'admIntKeyName')}</th>
                <th scope="col">{t(lang, 'admIntKeyPrefix')}</th>
                <th scope="col">{t(lang, 'admIntKeyScopes')}</th>
                <th scope="col">{t(lang, 'admIntKeyLastUsed')}</th>
                <th scope="col">{t(lang, 'admActions')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((k) => (
                <tr key={k.id} className={k.revokedAt ? 'is-disabled' : undefined}>
                  <td>{k.name}</td>
                  <td><code className="code">dbx_{k.prefix}_…</code></td>
                  <td>{k.scopes.map((s) => t(lang, scopeLabelKey(s))).join(', ')}</td>
                  <td>{k.lastUsedAt ? formatTimestamp(k.lastUsedAt, lang) : t(lang, 'admIntKeyNever')}</td>
                  <td className="actions">
                    {k.revokedAt ? (
                      <Badge tone="neutral">{t(lang, 'admIntKeyRevoked')}</Badge>
                    ) : (
                      <Button size="sm" variant="danger-ghost" onClick={() => { setRevErr(null); setRevoking(k); }} aria-label={`${t(lang, 'admIntKeyRevoke')}: ${k.name}`}>{t(lang, 'admIntKeyRevoke')}</Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {revoked.length > 0 && (
        <Button size="sm" variant="ghost" onClick={() => setShowRevoked((v) => !v)} aria-expanded={showRevoked} data-testid="keys-show-revoked">
          {tf(lang, showRevoked ? 'admIntKeyHideRevoked' : 'admIntKeyShowRevoked', { n: revoked.length })}
        </Button>
      )}
      {creating && (
        <CreateKeyDialog
          onClose={() => setCreating(false)}
          onCreated={(k, s) => {
            setCreating(false);
            setSecret(s);
            setItems((cur) => [k, ...(cur ?? [])]);
          }}
        />
      )}
      {secret !== null && <SecretDialog title={t(lang, 'admIntSecretKeyTitle')} secret={secret} onDone={() => setSecret(null)} />}
      {revoking && (
        <ConfirmDialog
          title={t(lang, 'admIntKeyRevoke')}
          message={tf(lang, 'admIntKeyRevokeConfirm', { name: revoking.name })}
          confirmLabel={t(lang, 'admIntKeyRevoke')}
          danger
          busy={busy}
          error={revErr}
          onConfirm={() => void revoke()}
          onCancel={() => setRevoking(null)}
        />
      )}
    </section>
  );
}

// ---- Webhooks -------------------------------------------------------------------------------------------------------

function HookDialog({ hook, onClose, onCreated, onSaved }: { hook?: WebhookItem; onClose: () => void; onCreated?: (h: WebhookItem, secret: string) => void; onSaved?: (h: WebhookItem) => void }) {
  const { client, lang } = useAdmin();
  const [url, setUrl] = useState(hook?.url ?? 'https://');
  const [events, setEvents] = useState<WebhookEvent[]>(hook?.events ?? ['meeting.created']);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const bad = validateHookForm({ url, events });
    if (bad) {
      setErr(t(lang, bad));
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      if (hook) {
        const patch: { url?: string; events?: WebhookEvent[] } = {};
        if (url.trim() !== hook.url) patch.url = url.trim();
        if ([...events].sort().join() !== [...hook.events].sort().join()) patch.events = events;
        if (Object.keys(patch).length === 0) {
          onClose();
          return;
        }
        onSaved?.(await client.updateWebhook(hook.id, patch));
      } else {
        const { secret, ...item } = await client.createWebhook({ url: url.trim(), events });
        onCreated?.(item, secret);
      }
    } catch (x) {
      setErr(t(lang, integrationErrorKey(x, 'hook')));
      setBusy(false);
    }
  };
  return (
    <Modal title={t(lang, hook ? 'admIntHookEdit' : 'admIntHookCreate')} onClose={onClose} escape={!busy}>
      <form onSubmit={(e) => void submit(e)} className="form">
        <TextField label={t(lang, 'admIntHookUrl')} type="url" required maxLength={2048} autoComplete="off" spellCheck={false} value={url} onChange={(e) => setUrl(e.target.value)} />
        <Checkboxes legend={t(lang, 'admIntHookEvents')} all={WEBHOOK_EVENTS} value={events} label={(v) => t(lang, eventLabelKey(v))} onChange={setEvents} />
        <ErrorBox text={err} />
        <div className="modal-actions">
          <Button type="button" onClick={onClose} disabled={busy}>{t(lang, 'cancel')}</Button>
          <Button type="submit" variant="primary" loading={busy}>{t(lang, hook ? 'admSave' : 'create')}</Button>
        </div>
      </form>
    </Modal>
  );
}

const STATUS_TONE: Record<DeliveryStatus, 'neutral' | 'success' | 'danger'> = { pending: 'neutral', delivered: 'success', dead: 'danger' };

function describeResult(d: DeliveryItem): string {
  if (d.lastError) return d.lastError;
  return d.lastStatus ? `HTTP ${d.lastStatus}` : '';
}

function DeliveriesDialog({ hook, lang, onClose }: { hook: WebhookItem; lang: Lang; onClose: () => void }) {
  const { client, report } = useAdmin();
  const [status, setStatus] = useState<DeliveryStatus | ''>('');
  const [state, setState] = useState<PagedState<DeliveryItem>>({ items: [], next: null });
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [resending, setResending] = useState<string | null>(null);
  const [resent, setResent] = useState('');
  const reqId = useRef(0);

  const resend = async (d: DeliveryItem) => {
    setResending(d.id);
    setErr(null);
    try {
      await client.redeliver(hook.id, d.id);
      setState((s) => ({ ...s, items: s.items.map((x) => (x.id === d.id ? { ...x, status: 'pending', attempts: 0, lastError: null, nextAttemptAt: new Date().toISOString() } : x)) }));
      setResent(t(lang, 'admIntDelResent'));
    } catch (e) {
      setErr(t(lang, report(e)));
    } finally {
      setResending(null);
    }
  };

  const load = useCallback(
    async (cursor: string | null) => {
      const id = ++reqId.current;
      setLoading(true);
      setErr(null);
      try {
        const page = await client.listDeliveries(hook.id, { status: status || undefined, limit: 25, cursor });
        if (id === reqId.current) setState((prev) => mergePage(prev, page, cursor !== null));
      } catch (e) {
        if (id === reqId.current) setErr(t(lang, report(e)));
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    },
    [client, hook.id, status, lang, report],
  );
  useEffect(() => {
    void load(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  return (
    <Modal title={`${t(lang, 'admIntDelTitle')}: ${hook.url}`} onClose={onClose} wide>
      <Select label={t(lang, 'admStatus')} value={status} onChange={(e) => setStatus(e.target.value as DeliveryStatus | '')}>
        <option value="">{t(lang, 'admIntDelStatusAll')}</option>
        {(['pending', 'delivered', 'dead'] as const).map((s) => <option key={s} value={s}>{t(lang, deliveryStatusKey(s))}</option>)}
      </Select>
      <ErrorBox text={err} />
      <Status text={resent} />
      {loading && state.items.length === 0 && <LoadingState label={t(lang, 'admLoading')} />}
      {!loading && !err && state.items.length === 0 && <p className="muted">{t(lang, 'admIntDelNone')}</p>}
      {state.items.length > 0 && (
        <TableWrap label={t(lang, 'admTableScroll')}>
          <table className="data" data-testid="int-deliveries">
            <thead>
              <tr>
                <th scope="col">{t(lang, 'admTime')}</th>
                <th scope="col">{t(lang, 'admIntDelEvent')}</th>
                <th scope="col">{t(lang, 'admStatus')}</th>
                <th scope="col">{t(lang, 'admIntDelAttempts')}</th>
                <th scope="col">{t(lang, 'admIntDelResult')}</th>
                <th scope="col">{t(lang, 'admIntDelNext')}</th>
                <th scope="col">{t(lang, 'admActions')}</th>
              </tr>
            </thead>
            <tbody>
              {state.items.map((d) => (
                <tr key={d.id}>
                  <td>{formatTimestamp(d.createdAt, lang)}</td>
                  <td>{d.eventType === 'webhook.test' ? t(lang, 'admIntHookTestEvent') : d.eventType}</td>
                  <td><Badge tone={STATUS_TONE[d.status]} dot>{t(lang, deliveryStatusKey(d.status))}</Badge></td>
                  <td>{d.attempts}</td>
                  <td>{describeResult(d)}</td>
                  <td>{d.status === 'pending' ? formatTimestamp(d.nextAttemptAt, lang) : ''}</td>
                  <td className="actions">
                    {d.status === 'dead' && (
                      <Button size="sm" loading={resending === d.id} onClick={() => void resend(d)} data-testid="hook-redeliver">{t(lang, 'admIntDelResend')}</Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      <div className="modal-actions">
        {state.next && <Button type="button" disabled={loading} onClick={() => void load(state.next)}>{t(lang, 'admLoadMore')}</Button>}
        <Button type="button" variant="primary" onClick={onClose}>{t(lang, 'admIntClose')}</Button>
      </div>
    </Modal>
  );
}

function Webhooks() {
  const { client, lang, report } = useAdmin();
  const [items, setItems] = useState<WebhookItem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<WebhookItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [delErr, setDelErr] = useState<string | null>(null);
  const [viewing, setViewing] = useState<WebhookItem | null>(null);
  const [editing, setEditing] = useState<WebhookItem | null>(null);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const replace = (h: WebhookItem) => setItems((cur) => (cur ?? []).map((x) => (x.id === h.id ? h : x)));

  const sendTest = async (h: WebhookItem) => {
    setRowBusy(`test:${h.id}`);
    setErr(null);
    setNotice('');
    try {
      await client.testWebhook(h.id);
      setNotice(tf(lang, 'admIntHookTestSent', { name: host(h.url) }));
    } catch (x) {
      setErr(t(lang, report(x)));
    } finally {
      setRowBusy(null);
    }
  };
  const togglePause = async (h: WebhookItem) => {
    setRowBusy(`pause:${h.id}`);
    setErr(null);
    setNotice('');
    try {
      const u = await client.updateWebhook(h.id, { paused: !h.paused });
      replace(u);
      setNotice(tf(lang, u.paused ? 'admIntHookPausedMsg' : 'admIntHookResumedMsg', { name: host(h.url) }));
    } catch (x) {
      setErr(t(lang, report(x)));
    } finally {
      setRowBusy(null);
    }
  };

  const load = useCallback(async () => {
    setErr(null);
    try {
      setItems(await client.listWebhooks());
    } catch (e) {
      setErr(t(lang, report(e)));
    }
  }, [client, lang, report]);
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  const host = (u: string) => {
    try {
      return new URL(u).host;
    } catch {
      return u;
    }
  };

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    setDelErr(null);
    try {
      await client.deleteWebhook(deleting.id);
      setItems((cur) => (cur ?? []).filter((h) => h.id !== deleting.id));
      setNotice(tf(lang, 'admIntHookDeletedMsg', { name: host(deleting.url) }));
      setDeleting(null);
    } catch (x) {
      setDelErr(t(lang, report(x)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="sec-int-hooks" className="int-block">
      {/* Title and the block's main action share one line. */}
      <div className="sec-head">
        <h3 id="sec-int-hooks" className="sub-title">{t(lang, 'admIntHooksTitle')}</h3>
        <div className="toolbar">
          <Button type="button" variant="secondary" onClick={() => setCreating(true)}>{t(lang, 'admIntHookCreate')}</Button>
        </div>
      </div>
      <p className="muted sec-lead">{t(lang, 'admIntHooksHint')}</p>
      <Status text={notice} />
      <ErrorBox text={err} />
      {items === null && !err && <LoadingState label={t(lang, 'admLoading')} />}
      {items !== null && items.length === 0 && <EmptyState compact title={t(lang, 'admIntHookNoItems')} />}
      {items !== null && items.length > 0 && (
        <TableWrap label={t(lang, 'admTableScroll')}>
          <table className="data" data-testid="int-hooks">
            <thead>
              <tr>
                <th scope="col">{t(lang, 'admIntHookUrl')}</th>
                <th scope="col">{t(lang, 'admIntHookEvents')}</th>
                <th scope="col">{t(lang, 'admStatus')}</th>
                <th scope="col">{t(lang, 'admCreated')}</th>
                <th scope="col">{t(lang, 'admActions')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((h) => (
                <tr key={h.id}>
                  <td className="wrap-anywhere">{h.url}</td>
                  <td>{h.events.map((e) => t(lang, eventLabelKey(e))).join(', ')}</td>
                  <td>
                    <Badge tone={h.paused ? 'neutral' : 'success'} dot>{t(lang, h.paused ? 'admIntHookPaused' : 'admActive')}</Badge>
                  </td>
                  <td>{formatTimestamp(h.createdAt, lang)}</td>
                  <td className="actions">
                    <Button size="sm" loading={rowBusy === `test:${h.id}` || rowBusy === `pause:${h.id}`} onClick={() => setEditing(h)} aria-label={`${t(lang, 'admEdit')}: ${host(h.url)}`} data-testid="hook-edit">{t(lang, 'admEdit')}</Button>
                    <RowMenu
                      lang={lang}
                      name={host(h.url)}
                      testId="hook-more"
                      items={[
                        { id: 'deliveries', label: t(lang, 'admIntHookDeliveries'), testId: 'hook-deliveries', onSelect: () => setViewing(h) },
                        { id: 'test', label: t(lang, 'admIntHookTest'), disabled: h.paused, testId: 'hook-test', onSelect: () => void sendTest(h) },
                        { id: 'pause', label: t(lang, h.paused ? 'admIntHookResume' : 'admIntHookPause'), testId: 'hook-pause', onSelect: () => void togglePause(h) },
                        { id: 'delete', label: t(lang, 'admIntHookDelete'), icon: <IconTrash size={16} />, tone: 'danger', separatorBefore: true, testId: 'hook-delete', onSelect: () => { setDelErr(null); setDeleting(h); } },
                      ]}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {creating && (
        <HookDialog
          onClose={() => setCreating(false)}
          onCreated={(h, s) => {
            setCreating(false);
            setSecret(s);
            setItems((cur) => [h, ...(cur ?? [])]);
          }}
        />
      )}
      {editing && (
        <HookDialog
          hook={editing}
          onClose={() => setEditing(null)}
          onSaved={(h) => {
            replace(h);
            setEditing(null);
            setNotice(tf(lang, 'admIntHookSaved', { name: host(h.url) }));
          }}
        />
      )}
      {secret !== null && <SecretDialog title={t(lang, 'admIntSecretHookTitle')} secret={secret} onDone={() => setSecret(null)} />}
      {viewing && <DeliveriesDialog hook={viewing} lang={lang} onClose={() => setViewing(null)} />}
      {deleting && (
        <ConfirmDialog
          title={t(lang, 'admIntHookDelete')}
          message={tf(lang, 'admIntHookDeleteConfirm', { name: host(deleting.url) })}
          confirmLabel={t(lang, 'admIntHookDelete')}
          danger
          busy={busy}
          error={delErr}
          onConfirm={() => void remove()}
          onCancel={() => setDeleting(null)}
        />
      )}
    </section>
  );
}

export function Integrations() {
  const { lang } = useAdmin();
  return (
    <section aria-labelledby="sec-integrations">
      <PageHead title={t(lang, 'admIntegrations')} titleId="sec-integrations" back={settingsBack(lang)} />
      <ApiKeys />
      <Webhooks />
    </section>
  );
}
