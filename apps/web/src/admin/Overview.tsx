import { QueryClientContext } from '@tanstack/react-query';
import { useCallback, useContext, useEffect, useState } from 'react';
import { PageHead } from '../pages/PageHead';
import { Panel } from '../attendance/Board';
import type { TodayView } from '../attendance/hrApi';
import { SetupGuide } from '../attendance/SetupGuide';
import { ShareLine } from '../attendance/TodayPeople';
import { t } from '../i18n';
import { adminPath, hrPath } from '../routes';
import { managedOrg, setManagedOrg } from '../platform/manage';
import { navigate, onLinkClick } from '../shell/nav';
import { ActionBar, Badge, Button, EmptyState, IconActivity, IconButton, IconCheckCircle, IconChevronRight, IconEdit, IconRefresh, LoadingState, TextField } from '../ui';
import { dateText } from '../ui/dates';
import { useRefreshOnReturn } from '../ui/useRefreshOnReturn';
import { AddPerson } from './AddPerson';
import type { Department, Overview as OverviewData } from './client';
import { pt, type PanelKey } from './i18n-panel';
import { loadTodo, type Todo } from './todo';
import { ErrorBox, Modal, Status, tf, useAdmin } from './ui';
import '../superadmin/platform.css';

/** Seats at or above this share of the limit are flagged. */
const SEATS_WARN = 0.9;

/** One thing to look at: the whole row leads to the page where it is dealt with. */
function Go({ to, id, tone, badge, children }: { to: string; id: string; tone?: 'warning' | 'danger'; badge?: React.ReactNode; children: React.ReactNode }) {
  return (
    <a href={to} onClick={(e) => onLinkClick(e, to)} data-testid={`ov-${id}`}>
      <span className="set-index__text">{children}</span>
      {badge === undefined ? null : <Badge tone={tone}>{badge}</Badge>}
      <IconChevronRight size={18} />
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

const LINK: Record<'requests' | 'missing' | 'expiring' | 'invites', { text: PanelKey; to: string }> = {
  requests: { text: 'todoRequests', to: hrPath('team') },
  missing: { text: 'todoMissing', to: `${hrPath('files')}#missing` },
  expiring: { text: 'todoExpiring', to: `${hrPath('files')}#expiring` },
  invites: { text: 'todoInvites', to: hrPath('people') },
};

/**
 * The first page of the organisation administrator's panel: what waits for them, today in one line, and the organisation's
 * numbers. The lists themselves are on their own pages (owner request 2026-12-25: nothing twice).
 */
export function Overview({ todo: ask = loadTodo }: { todo?: () => Promise<Todo> }) {
  const { client, lang, report } = useAdmin();
  const queries = useContext(QueryClientContext); // absent in tests and labs without the app's data layer
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [data, setData] = useState<OverviewData | null>(null);
  const [today, setToday] = useState<TodayView | null>(null);
  const [todo, setTodo] = useState<Todo | null>(null);
  const [depts, setDepts] = useState<Department[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    setErr(null);
    setBusy(true);
    try {
      const [o, d, w] = await Promise.all([client.overview(), client.today(), ask()]);
      setData(o);
      setToday(d);
      setTodo(w);
      setLoadedAt(Date.now());
    } catch (e) {
      setErr(t(lang, report(e)));
    } finally {
      setBusy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, lang, report]);
  useEffect(() => {
    void load();
    client.listDepartments().then(setDepts).catch(() => setDepts([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);
  useRefreshOnReturn(load, loadedAt);

  // Everything that wants the admin's attention, most serious first; each links to where it is fixed.
  function issues(d: OverviewData) {
    const out: Array<{ id: string; tone: 'warning' | 'danger'; text: string; to: string; link: string }> = [];
    if (d.kmsStatus === 'denied' || d.kmsStatus === 'unreachable') {
      out.push({ id: 'kms', tone: 'danger', text: t(lang, d.kmsStatus === 'denied' ? 'admIssueKmsDenied' : 'admIssueKmsUnreachable'), to: adminPath('encryption'), link: t(lang, 'admEncryption') });
    }
    if (d.seatsLimit && d.users >= d.seatsLimit * SEATS_WARN) {
      out.push({ id: 'seats', tone: d.users >= d.seatsLimit ? 'danger' : 'warning', text: tf(lang, 'admIssueSeats', { used: d.users, limit: d.seatsLimit }), to: hrPath('people'), link: t(lang, 'admUsers') });
    }
    if (d.failedWebhooks7d) {
      out.push({ id: 'webhooks', tone: 'warning', text: tf(lang, 'admIssueWebhooks', { n: d.failedWebhooks7d }), to: adminPath('integrations'), link: t(lang, 'admIntegrations') });
    }
    return out;
  }

  const changed = (notice = '') => {
    setMsg(notice);
    void load();
  };
  const nobody = today !== null && today.departments.length === 0;
  const waiting = data && todo ? ([['requests', todo.requests], ['missing', todo.missing], ['expiring', todo.expiring], ['invites', data.pendingInvitations ?? 0]] as const).flatMap(([id, n]) => (n ? [{ id, n }] : [])) : [];
  const attention = data ? issues(data) : [];
  const partly = todo !== null && (todo.requests === null || todo.missing === null);

  return (
    <section className="sa" aria-labelledby="sec-overview">
      <PageHead
        title={t(lang, managedOrg() ? 'shGroupOrg' : 'admOverview')}
        titleId="sec-overview"
        lead={
          <span className="ov-org">
            {data ? (
              <>
                <span data-testid="ov-org">{data.org.name}</span>
                <IconButton label={t(lang, 'admOrgRename')} icon={<IconEdit size={16} />} size="sm" onClick={() => setRenaming(true)} data-testid="ov-org-rename" />
              </>
            ) : null}
            {today ? <span className="muted">{dateText(lang, new Date(`${today.date}T00:00:00Z`), { timeZone: 'UTC' })}</span> : null}
          </span>
        }
        actions={<ActionBar context="header">
          <Button variant="secondary" icon={<IconRefresh size={18} />} loading={busy} onClick={() => void load()}>{t(lang, 'hrRefresh')}</Button>
          <AddPerson
            depts={depts}
            onCreated={(u) => changed(tf(lang, 'empCreated', { name: u.displayName, login: u.login ?? '' }))}
            onInvited={changed}
          />
        </ActionBar>}
      />
      <Status text={msg} />
      {renaming && data && (
        <OrgRenameDialog
          name={data.org.name}
          onClose={() => setRenaming(false)}
          onSaved={(org) => {
            setData({ ...data, org });
            // The name in the side panel, the switcher and the path above the page.
            void queries?.invalidateQueries({ queryKey: ['orgs'] });
            const managed = managedOrg();
            if (managed) {
              setManagedOrg({ ...managed, name: org.name });
              navigate(`${location.pathname}${location.hash}`, { replace: true }); // the path is drawn again with it
            }
            setRenaming(false);
            setMsg(tf(lang, 'admOrgRenamed', { name: org.name }));
          }}
        />
      )}
      <ErrorBox text={err} />
      {!data && !err && <LoadingState label={t(lang, 'admLoading')} />}
      {data && today && todo && (
        <div className="adm-stack">
          <SetupGuide lang={lang} client={client} letterhead={todo.letterhead} />
          <Panel title={pt(lang, 'todo')} icon={<IconCheckCircle size={20} />} count={waiting.length + attention.length || undefined} testId="ov-todo">
            {partly ? <p className="muted ov-none">{pt(lang, 'todoPart')}</p> : null}
            {waiting.length + attention.length > 0 ? (
              <ul className="set-index set-index--one">
                {attention.map((i) => (
                  <li key={i.id}>
                    <Go to={i.to} tone={i.tone} id={`issue-${i.id}`} badge={i.link}>{i.text}</Go>
                  </li>
                ))}
                {waiting.map(({ id, n }) => (
                  <li key={id}>
                    <Go to={LINK[id].to} tone={id === 'expiring' ? 'danger' : 'warning'} id={id} badge={n}>{pt(lang, LINK[id].text)}</Go>
                  </li>
                ))}
              </ul>
            ) : partly ? null : <p className="muted ov-none">{pt(lang, 'todoNone')}</p>}
          </Panel>
          <Panel title={pt(lang, 'today')} icon={<IconActivity size={20} />} testId="ov-today">
            {nobody ? <EmptyState compact title={t(lang, 'hrNoPeople')} description={t(lang, 'hrNoPeopleHint')} /> : (
              <>
                <div className="ov-share"><ShareLine c={today.totals} lang={lang} /></div>
                <ul className="set-index set-index--one">
                  <li><Go to={hrPath('today')} id="today-more">{pt(lang, 'todayMore')}</Go></li>
                </ul>
              </>
            )}
          </Panel>
          <dl className="stats" aria-label={pt(lang, 'org')}>
            <div className="stat"><dt>{t(lang, 'admUserCount')}</dt><dd>{data.users}</dd></div>
            <div className="stat">
              <dt>{t(lang, 'admSeats')}</dt>
              <dd>{data.seatsLimit === null ? t(lang, 'admUnlimited') : `${data.users} / ${data.seatsLimit}`}</dd>
              {data.seatsLimit ? <progress className="ov-meter" value={Math.min(data.users, data.seatsLimit)} max={data.seatsLimit} aria-hidden="true" /> : null}
            </div>
            <div className="stat"><dt>{t(lang, 'admMeetings30')}</dt><dd>{data.meetingsLast30d}</dd></div>
            <div className="stat"><dt>{t(lang, 'admLiveMeetings')}</dt><dd data-testid="ov-live">{data.liveMeetings ?? 0}</dd></div>
          </dl>
        </div>
      )}
    </section>
  );
}
