import { LoadingState, Button, ButtonLink, IconButton, IconEdit, IconPlus, IconSettings, IconShieldCheck, IconUsers, TextField } from '../ui';
import { OPEN_INVITE } from './helpers';
import { onLinkClick } from '../shell/nav';
import { adminPath, canonicalPath } from '../routes';
import { useCallback, useEffect, useState } from 'react';
import { t } from '../i18n';
import type { Overview as OverviewData } from './client';
import { ErrorBox, Modal, Status, tf, useAdmin } from './ui';
import { Alert } from '../ui';

/** Seats at or above this share of the limit are flagged. */
const SEATS_WARN = 0.9;

/** Links of the overview: a section of the console ("settings/security") or a page of HR ("users"), each at its own address. */
function Go({ to, children }: { to: string; children: React.ReactNode }) {
  const [section = '', tab = ''] = to.split('/');
  const path = canonicalPath(adminPath(section, tab));
  return (
    <a href={path} onClick={(e) => onLinkClick(e, path)} className="ov-link" data-testid={`ov-go-${to}`}>
      {children}
    </a>
  );
}

/** Renames the organization (the sign-up no longer asks for a name, so this is where the real one is set). */
function OrgRenameDialog({ name: current, onClose, onSaved }: { name: string; onClose: () => void; onSaved: (org: OverviewData['org']) => void }) {
  const { client, lang, report } = useAdmin();
  const [name, setName] = useState(current);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = name.trim().replace(/\s+/g, ' ');
    if (n === current) {
      onClose();
      return;
    }
    if (n.length < 2) {
      setErr(t(lang, 'admOrgNameShort'));
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      onSaved(await client.renameOrganization(n));
    } catch (x) {
      setErr(t(lang, report(x)));
      setBusy(false);
    }
  };
  return (
    <Modal title={t(lang, 'admOrgRename')} onClose={onClose} escape={!busy}>
      <form onSubmit={(e) => void submit(e)} className="form">
        <TextField label={t(lang, 'admOrgName')} hint={t(lang, 'admOrgNameHint')} required minLength={2} maxLength={80} autoComplete="organization" value={name} onChange={(e) => setName(e.target.value)} data-testid="ov-org-name" />
        <ErrorBox text={err} />
        <div className="modal-actions">
          <Button type="button" onClick={onClose} disabled={busy}>{t(lang, 'cancel')}</Button>
          <Button type="submit" variant="primary" loading={busy} data-testid="ov-org-save">{t(lang, 'admSave')}</Button>
        </div>
      </form>
    </Modal>
  );
}

export function Overview() {
  const { client, lang, report } = useAdmin();
  const [data, setData] = useState<OverviewData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    setErr(null);
    try {
      setData(await client.overview());
    } catch (e) {
      setErr(t(lang, report(e)));
    }
  }, [client, lang, report]);
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  // Everything that wants the admin's attention, most serious first; each links to where it is fixed.
  function issues(d: OverviewData) {
    const out: Array<{ id: string; tone: 'warning' | 'danger' | 'info'; text: string; to: string; link: string }> = [];
    if (d.kmsStatus === 'denied' || d.kmsStatus === 'unreachable') {
      out.push({ id: 'kms', tone: 'danger', text: t(lang, d.kmsStatus === 'denied' ? 'admIssueKmsDenied' : 'admIssueKmsUnreachable'), to: 'encryption', link: t(lang, 'admEncryption') });
    }
    if (d.seatsLimit && d.users >= d.seatsLimit * SEATS_WARN) {
      out.push({ id: 'seats', tone: d.users >= d.seatsLimit ? 'danger' : 'warning', text: tf(lang, 'admIssueSeats', { used: d.users, limit: d.seatsLimit }), to: 'users', link: t(lang, 'admUsers') });
    }
    if (d.failedWebhooks7d) {
      out.push({ id: 'webhooks', tone: 'warning', text: tf(lang, 'admIssueWebhooks', { n: d.failedWebhooks7d }), to: 'integrations', link: t(lang, 'admIntegrations') });
    }
    if (d.pendingInvitations) {
      out.push({ id: 'invites', tone: 'info', text: tf(lang, 'admIssueInvites', { n: d.pendingInvitations }), to: 'users', link: t(lang, 'admUsers') });
    }
    return out;
  }

  return (
    <section aria-labelledby="sec-overview">
      {/* The organization's name sits beside the heading (no card of its own); its technical slug stays out of a manager's way. */}
      <div className="sec-head">
        <h2 id="sec-overview" className="sec-title">{t(lang, 'admOverview')}</h2>
        {data && (
          <p className="ov-org">
            <span data-testid="ov-org">{data.org.name}</span>
            <IconButton label={t(lang, 'admOrgRename')} icon={<IconEdit size={16} />} size="sm" onClick={() => setRenaming(true)} data-testid="ov-org-rename" />
          </p>
        )}
      </div>
      <Status text={msg} />
      {renaming && data && (
        <OrgRenameDialog
          name={data.org.name}
          onClose={() => setRenaming(false)}
          onSaved={(org) => {
            setData({ ...data, org });
            setRenaming(false);
            setMsg(tf(lang, 'admOrgRenamed', { name: org.name }));
          }}
        />
      )}
      <ErrorBox text={err} />
      {err && <Button onClick={() => void load()}>{t(lang, 'admRetry')}</Button>}
      {!data && !err && <LoadingState label={t(lang, 'admLoading')} />}
      {data && (
        <>
          <dl className="stats">
            <div className="stat"><dt>{t(lang, 'admUserCount')}</dt><dd>{data.users}</dd></div>
            <div className="stat">
              <dt>{t(lang, 'admSeats')}</dt>
              <dd>{data.seatsLimit === null ? `${data.users} · ${t(lang, 'admUnlimited')}` : `${data.users} / ${data.seatsLimit}`}</dd>
              {data.seatsLimit ? (
                <progress className="ov-meter" value={Math.min(data.users, data.seatsLimit)} max={data.seatsLimit} aria-hidden="true" />
              ) : null}
            </div>
            <div className="stat"><dt>{t(lang, 'admMeetings30')}</dt><dd>{data.meetingsLast30d}</dd></div>
            {data.liveMeetings !== undefined && (
              <div className="stat"><dt>{t(lang, 'admLiveMeetings')}</dt><dd data-testid="ov-live">{data.liveMeetings}</dd></div>
            )}
          </dl>
          <div className="ov-attention" data-testid="ov-attention">
            <h3 className="sub-title">{t(lang, 'admNeedsLook')}</h3>
            {issues(data).length === 0 ? (
              <p className="muted" data-testid="ov-all-good">{t(lang, 'admAllGood')}</p>
            ) : (
              issues(data).map((i) => (
                <Alert key={i.id} tone={i.tone}>
                  <span data-testid={`ov-issue-${i.id}`}>{i.text}</span> <Go to={i.to}>{i.link}</Go>
                </Alert>
              ))
            )}
          </div>
          {/* The everyday jobs of an administrator, one press away (the menu has the rest). */}
          <div className="ov-actions" data-testid="ov-actions">
            <h3 className="sub-title">{t(lang, 'admQuickActions')}</h3>
            <div className="ov-actions__row">
              <ButtonLink href="/hr/people" variant="primary" icon={<IconPlus size={16} />} onClick={(e) => { sessionStorage.setItem(OPEN_INVITE, '1'); onLinkClick(e, '/hr/people'); }} data-testid="ov-invite">
                {t(lang, 'admInvite')}
              </ButtonLink>
              <ButtonLink href="/hr/people" icon={<IconUsers size={16} />} onClick={(e) => onLinkClick(e, '/hr/people')}>{t(lang, 'admUsers')}</ButtonLink>
              <ButtonLink href="/admin/settings" icon={<IconSettings size={16} />} onClick={(e) => onLinkClick(e, '/admin/settings')}>{t(lang, 'admSettings')}</ButtonLink>
              <ButtonLink href="/admin/audit" icon={<IconShieldCheck size={16} />} onClick={(e) => onLinkClick(e, '/admin/audit')}>{t(lang, 'admAudit')}</ButtonLink>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
