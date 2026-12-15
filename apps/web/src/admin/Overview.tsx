import { Button, ButtonLink, IconPlus, IconSettings, IconShieldCheck, IconUsers } from '../ui';
import { OPEN_INVITE } from './helpers';
import { useCallback, useEffect, useState } from 'react';
import { t } from '../i18n';
import type { Overview as OverviewData } from './client';
import { ErrorBox, tf, useAdmin } from './ui';
import { Alert } from '../ui';

/** Seats at or above this share of the limit are flagged. */
const SEATS_WARN = 0.9;

/** Links of the overview go to the section by its hash; AdminApp follows hash changes. */
function Go({ to, children }: { to: string; children: React.ReactNode }) {
  return (
    <a href={`#${to}`} className="ov-link" data-testid={`ov-go-${to}`}>
      {children}
    </a>
  );
}

export function Overview() {
  const { client, lang, report } = useAdmin();
  const [data, setData] = useState<OverviewData | null>(null);
  const [err, setErr] = useState<string | null>(null);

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
        {data && <p className="ov-org" data-testid="ov-org">{data.org.name}</p>}
      </div>
      <ErrorBox text={err} />
      {err && <Button onClick={() => void load()}>{t(lang, 'admRetry')}</Button>}
      {!data && !err && <p className="muted" role="status">{t(lang, 'admLoading')}</p>}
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
              <ButtonLink href="#users" variant="primary" icon={<IconPlus size={16} />} onClick={() => sessionStorage.setItem(OPEN_INVITE, '1')} data-testid="ov-invite">
                {t(lang, 'admInvite')}
              </ButtonLink>
              <ButtonLink href="#users" icon={<IconUsers size={16} />}>{t(lang, 'admUsers')}</ButtonLink>
              <ButtonLink href="#settings" icon={<IconSettings size={16} />}>{t(lang, 'msAdminTitle')}</ButtonLink>
              <ButtonLink href="#audit" icon={<IconShieldCheck size={16} />}>{t(lang, 'admAudit')}</ButtonLink>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
