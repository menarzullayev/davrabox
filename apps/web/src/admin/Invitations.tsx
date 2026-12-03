import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { FRESH, keys } from '../data/freshness';
import { t } from '../i18n';
import { Badge, Button, Checkbox, TextField } from '../ui';
import type { Invitation, IssuedInvitation } from './client';
import { ConfirmDialog, ErrorBox, Modal, Status, tf, useAdmin } from './ui';

// Invite links (owner decisions 25-31, 2026-12-02): the link is shown once when it is made, email is optional and off by
// default, and "New link" replaces a lost link (only a hash of the token is stored, so an old link cannot be shown again).

function LinkResult({ issued, onDone }: { issued: IssuedInvitation; onDone: () => void }) {
  const { lang } = useAdmin();
  const [copied, setCopied] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(issued.link);
      setCopied(true);
    } catch {
      field.current?.focus(); // Clipboard API unavailable: select the text so the person can copy it by hand
      field.current?.select();
    }
  };
  const mail = issued.email;
  const mailNote = !mail.requested ? '' : mail.sent ? tf(lang, 'admInviteMailSent', { email: issued.invitation.email }) : t(lang, mail.reason === 'mail_failed' ? 'admInviteMailFailed' : 'admInviteMailOff');
  return (
    <Modal title={t(lang, 'admInviteLinkReady')} onClose={onDone}>
      <p className="muted">{issued.invitation.email}</p>
      <div className="warn" role="note">{t(lang, 'admInviteLinkWarn')}</div>
      <div className="row">
        <TextField ref={field} readOnly label={t(lang, 'admInviteLinkReady')} value={issued.link} className="code" autoComplete="off" spellCheck={false} onFocus={(e) => e.currentTarget.select()} data-testid="invite-link" />
        <Button type="button" onClick={() => void copy()}>{t(lang, 'admInviteCopy')}</Button>
      </div>
      <Status text={copied ? t(lang, 'admCopied') : mailNote} />
      <div className="modal-actions">
        <Button type="button" className="primary" variant="primary" onClick={onDone}>{t(lang, 'admTempPwDone')}</Button>
      </div>
    </Modal>
  );
}

export function InviteDialog({ onClose, onIssued }: { onClose: () => void; onIssued: () => void }) {
  const { client, lang, report } = useAdmin();
  const [email, setEmail] = useState('');
  const [sendEmail, setSendEmail] = useState(false); // off by default: the email quota is limited (decision 25a)
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [issued, setIssued] = useState<IssuedInvitation | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const r = await client.createInvitation({ email: email.trim(), sendEmail, lang });
      setIssued(r);
      onIssued();
    } catch (x) {
      setErr(t(lang, report(x, { conflict: 'admInviteErrConflict' })));
    } finally {
      setBusy(false);
    }
  };
  if (issued) return <LinkResult issued={issued} onDone={onClose} />;
  return (
    <Modal title={t(lang, 'admInvite')} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="form">
        <p className="muted">{t(lang, 'admInviteIntro')}</p>
        <TextField label={t(lang, 'admEmail')} type="email" required maxLength={254} autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} data-testid="invite-email" />
        <Checkbox label={t(lang, 'admInviteSendEmail')} hint={t(lang, 'admInviteEmailHint')} checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} data-testid="invite-send-email" />
        <ErrorBox text={err} />
        <div className="modal-actions">
          <Button type="button" onClick={onClose}>{t(lang, 'cancel')}</Button>
          <Button type="submit" className="primary" variant="primary" disabled={busy} data-testid="invite-submit">{t(lang, 'admInviteCreate')}</Button>
        </div>
      </form>
    </Modal>
  );
}

const fmtDate = (iso: string, lang: string) => new Date(iso).toLocaleDateString(lang === 'uz' ? 'uz-UZ' : lang === 'ru' ? 'ru-RU' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** Invitations that were sent and not used yet. Hidden while there are none. */
export function PendingInvitations({ refreshKey }: { refreshKey: number }) {
  const { client, lang, report } = useAdmin();
  const [issued, setIssued] = useState<IssuedInvitation | null>(null);
  const [revoking, setRevoking] = useState<Invitation | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const qc = useQueryClient();
  // Admin list class: reloads every 60 s, when the tab returns, and at once after an action (decisions 67-69).
  const listQ = useQuery({ queryKey: keys.invitations('me'), queryFn: () => client.listInvitations().then((r) => r.items), ...FRESH.admin, retry: false });
  const items: Invitation[] = listQ.data ?? [];
  const load = () => void qc.invalidateQueries({ queryKey: keys.invitations('me') });
  useEffect(() => {
    if (refreshKey > 0) load(); // a new invitation was just made elsewhere on the page
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const renew = async (i: Invitation) => {
    setBusy(i.id);
    setErr(null);
    try {
      setIssued(await client.renewInvitation(i.id, { sendEmail: false, lang }));
      load();
    } catch (x) {
      setErr(t(lang, report(x)));
    } finally {
      setBusy(null);
    }
  };
  const revoke = async () => {
    if (!revoking) return;
    setBusy(revoking.id);
    setErr(null);
    try {
      await client.revokeInvitation(revoking.id);
      setRevoking(null);
      load();
    } catch (x) {
      setErr(t(lang, report(x)));
    } finally {
      setBusy(null);
    }
  };

  if (!items.length && !issued) return null;
  return (
    <section aria-labelledby="sec-pending" className="inv-pending" data-testid="pending-invitations">
      <h3 id="sec-pending" className="sec-subtitle">{t(lang, 'admPendingTitle')}</h3>
      <ErrorBox text={err} />
      <ul className="inv-list">
        {items.map((i) => (
          <li key={i.id} className="inv-item">
            <span className="inv-email">{i.email}</span>
            <span className="inv-meta">{i.expired ? <Badge tone="neutral">{t(lang, 'admPendingExpired')}</Badge> : tf(lang, 'admPendingExpires', { date: fmtDate(i.expiresAt, lang) })}</span>
            <span className="inv-actions">
              <Button onClick={() => void renew(i)} disabled={busy === i.id} aria-label={`${t(lang, 'admPendingNewLink')}: ${i.email}`}>{t(lang, 'admPendingNewLink')}</Button>
              <Button onClick={() => { setErr(null); setRevoking(i); }} aria-label={`${t(lang, 'admPendingRevoke')}: ${i.email}`}>{t(lang, 'admPendingRevoke')}</Button>
            </span>
          </li>
        ))}
      </ul>
      {issued && <LinkResult issued={issued} onDone={() => setIssued(null)} />}
      {revoking && (
        <ConfirmDialog
          title={t(lang, 'admPendingRevoke')}
          message={tf(lang, 'admPendingRevokeConfirm', { email: revoking.email })}
          confirmLabel={t(lang, 'admConfirm')}
          danger
          busy={busy === revoking.id}
          error={err}
          onConfirm={() => void revoke()}
          onCancel={() => setRevoking(null)}
        />
      )}
    </section>
  );
}
