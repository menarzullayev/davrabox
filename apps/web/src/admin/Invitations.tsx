import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { FRESH, keys } from '../data/freshness';
import { t } from '../i18n';
import { Badge, Button, Checkbox, TextField } from '../ui';
import type { Invitation, IssuedInvitation } from './client';
import { adminErrorKey } from './helpers';
import { ConfirmDialog, ErrorBox, Modal, Status, tf, useAdmin } from './ui';
import { dateText } from '../ui/dates';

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
    <Modal title={t(lang, 'admInviteLinkReady')} onClose={onDone} escape={copied}>
      <p className="muted">{issued.invitation.email}</p>
      <div className="warn" role="note">{t(lang, 'admInviteLinkWarn')}</div>
      <div className="row">
        <TextField ref={field} readOnly label={t(lang, 'admInviteLinkReady')} value={issued.link} className="code" autoComplete="off" spellCheck={false} onFocus={(e) => e.currentTarget.select()} data-testid="invite-link" />
        <Button type="button" onClick={() => void copy()}>{t(lang, 'admInviteCopy')}</Button>
      </div>
      <Status text={copied ? t(lang, 'admCopied') : mailNote} />
      <div className="modal-actions">
        <Button type="button" variant="primary" onClick={onDone}>{t(lang, 'admTempPwDone')}</Button>
      </div>
    </Modal>
  );
}

/** Splits the invite box into addresses: commas, semicolons, spaces or new lines; duplicates dropped, case kept. */
export function parseEmails(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const e = raw.trim();
    if (!e || seen.has(e.toLowerCase())) continue;
    seen.add(e.toLowerCase());
    out.push(e);
  }
  return out;
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MAX_BULK_INVITES = 50;

/** Results of a multi-address invitation: every link once, with one button that copies them all. */
function BulkResult({ issued, failed, onDone }: { issued: IssuedInvitation[]; failed: Array<{ email: string; reason: string }>; onDone: () => void }) {
  const { lang } = useAdmin();
  const [copied, setCopied] = useState(false);
  const all = issued.map((i) => `${i.invitation.email}\t${i.link}`).join('\n');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(all);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <Modal title={tf(lang, 'admInviteBulkDone', { n: issued.length })} onClose={onDone} escape={copied || issued.length === 0} wide>
      {issued.length > 0 && <div className="warn" role="note">{t(lang, 'admInviteLinkWarn')}</div>}
      {issued.length > 0 && (
        <textarea className="code inv-bulk-links" readOnly rows={Math.min(10, issued.length + 1)} value={all} aria-label={t(lang, 'admInviteLinkReady')} onFocus={(e) => e.currentTarget.select()} data-testid="invite-bulk-links" />
      )}
      {failed.length > 0 && (
        <div className="error" role="alert">
          <p>{t(lang, 'admInviteBulkFailed')}</p>
          <ul>
            {failed.map((f) => (
              <li key={f.email}>
                {f.email} — {f.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Status text={copied ? t(lang, 'admCopied') : ''} />
      <div className="modal-actions">
        {issued.length > 0 && <Button type="button" onClick={() => void copy()} data-testid="invite-bulk-copy">{t(lang, 'admInviteCopyAll')}</Button>}
        <Button type="button" variant="primary" onClick={onDone}>{t(lang, 'admTempPwDone')}</Button>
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
  const [bulk, setBulk] = useState<{ issued: IssuedInvitation[]; failed: Array<{ email: string; reason: string }> } | null>(null);
  const [progress, setProgress] = useState('');
  const emails = parseEmails(email);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (emails.length === 0) {
      setErr(t(lang, 'admInviteNoEmail'));
      return;
    }
    const bad = emails.filter((x) => !EMAIL_RE.test(x) || x.length > 254);
    if (bad.length > 0) {
      setErr(tf(lang, 'admInviteBadEmail', { list: bad.join(', ') }));
      return;
    }
    if (emails.length > MAX_BULK_INVITES) {
      setErr(tf(lang, 'admInviteTooMany', { n: MAX_BULK_INVITES }));
      return;
    }
    setBusy(true);
    setErr(null);
    if (emails.length === 1) {
      try {
        const r = await client.createInvitation({ email: emails[0]!, sendEmail, lang });
        setIssued(r);
        onIssued();
      } catch (x) {
        setErr(t(lang, report(x, { conflict: 'admInviteErrConflict' })));
      } finally {
        setBusy(false);
      }
      return;
    }
    // Several addresses: one request each, in order, so one refusal (already a member) does not stop the rest.
    const ok: IssuedInvitation[] = [];
    const failed: Array<{ email: string; reason: string }> = [];
    for (const [n, addr] of emails.entries()) {
      setProgress(tf(lang, 'admInviteProgress', { n: n + 1, total: emails.length }));
      try {
        ok.push(await client.createInvitation({ email: addr, sendEmail, lang }));
      } catch (x) {
        failed.push({ email: addr, reason: t(lang, report(x, { conflict: 'admInviteErrConflict' })) });
      }
    }
    setProgress('');
    setBusy(false);
    if (ok.length > 0) onIssued();
    setBulk({ issued: ok, failed });
  };
  if (issued) return <LinkResult issued={issued} onDone={onClose} />;
  if (bulk) return <BulkResult issued={bulk.issued} failed={bulk.failed} onDone={onClose} />;
  return (
    <Modal title={t(lang, 'admInvite')} onClose={onClose} escape={!busy}>
      <form onSubmit={(e) => void submit(e)} className="form" noValidate>
        <p className="muted">{t(lang, 'admInviteIntro')}</p>
        <div className="dx-field">
          <label className="dx-field__label" htmlFor="inv-emails">{t(lang, 'admInviteEmails')}</label>
          <textarea
            id="inv-emails"
            className="dx-input inv-emails"
            rows={3}
            maxLength={MAX_BULK_INVITES * 260}
            autoComplete="off"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            data-testid="invite-email"
            aria-describedby="inv-emails-hint"
          />
          <div className="dx-field__hint" id="inv-emails-hint">
            {emails.length > 1 ? tf(lang, 'admInviteCount', { n: emails.length }) : t(lang, 'admInviteEmailsHint')}
          </div>
        </div>
        <Checkbox label={t(lang, 'admInviteSendEmail')} hint={t(lang, 'admInviteEmailHint')} checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} data-testid="invite-send-email" />
        <ErrorBox text={err} />
        <Status text={progress} />
        <div className="modal-actions">
          <Button type="button" onClick={onClose} disabled={busy}>{t(lang, 'cancel')}</Button>
          <Button type="submit" variant="primary" loading={busy} data-testid="invite-submit">
            {emails.length > 1 ? tf(lang, 'admInviteCreateN', { n: emails.length }) : t(lang, 'admInviteCreate')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}


const fmtDate = (iso: string, lang: string) => dateText(lang === 'en' ? 'en-GB' : lang, new Date(iso));

/** Invitations that were sent and not used yet. Hidden while there are none. */
export function PendingInvitations({ refreshKey }: { refreshKey: number }) {
  const { client, lang, report } = useAdmin();
  const [issued, setIssued] = useState<IssuedInvitation | null>(null);
  const [revoking, setRevoking] = useState<Invitation | null>(null);
  // A new link makes the old one stop working: asked first, since the person may already have the old one.
  // An expired link no longer works anyway, so its new link is made at once.
  const [renewing, setRenewing] = useState<Invitation | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const qc = useQueryClient();
  // Admin list class: reloads every 60 s, when the tab returns, and at once after an action (decisions 67-69).
  const listQ = useQuery({ queryKey: keys.invitations('me'), queryFn: () => client.listInvitations().then((r) => r.items), ...FRESH.admin, retry: false });
  const items: Invitation[] = listQ.data ?? [];
  // A failed load is shown (it used to hide the whole list silently); a 403 also ends the admin view through report().
  useEffect(() => {
    if (listQ.error) report(listQ.error);
  }, [listQ.error, report]);
  const listErr = listQ.isError ? t(lang, adminErrorKey(listQ.error)) : null;
  // While a confirmation is open its error shows inside that dialog only, not twice.
  const dialogOpen = renewing !== null || revoking !== null;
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
      setRenewing(null);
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

  if (!items.length && !issued && !listErr) return null;
  return (
    <section aria-labelledby="sec-pending" className="inv-pending" data-testid="pending-invitations">
      <h3 id="sec-pending" className="sec-subtitle">{t(lang, 'admPendingTitle')}</h3>
      <ErrorBox text={listErr} />
      <ErrorBox text={dialogOpen ? null : err} />
      <ul className="inv-list">
        {items.map((i) => (
          <li key={i.id} className="inv-item">
            <span className="inv-email">{i.email}</span>
            <span className="inv-meta">{i.expired ? <Badge tone="neutral">{t(lang, 'admPendingExpired')}</Badge> : tf(lang, 'admPendingExpires', { date: fmtDate(i.expiresAt, lang) })}</span>
            <span className="inv-actions">
              <Button size="sm" onClick={() => { setErr(null); if (i.expired) void renew(i); else setRenewing(i); }} loading={busy === i.id && !revoking} aria-label={`${t(lang, 'admPendingNewLink')}: ${i.email}`}>{t(lang, 'admPendingNewLink')}</Button>
              <Button size="sm" variant="danger-ghost" onClick={() => { setErr(null); setRevoking(i); }} aria-label={`${t(lang, 'admPendingRevoke')}: ${i.email}`}>{t(lang, 'admPendingRevoke')}</Button>
            </span>
          </li>
        ))}
      </ul>
      {issued && <LinkResult issued={issued} onDone={() => setIssued(null)} />}
      {renewing && (
        <ConfirmDialog
          title={t(lang, 'admPendingNewLink')}
          message={tf(lang, 'admPendingRenewConfirm', { email: renewing.email })}
          confirmLabel={t(lang, 'admPendingNewLinkGo')}
          busy={busy === renewing.id}
          error={err}
          onConfirm={() => void renew(renewing)}
          onCancel={() => setRenewing(null)}
        />
      )}
      {revoking && (
        <ConfirmDialog
          title={t(lang, 'admPendingRevoke')}
          message={tf(lang, 'admPendingRevokeConfirm', { email: revoking.email })}
          confirmLabel={t(lang, 'admPendingRevoke')}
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
