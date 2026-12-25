import { QueryClientContext } from '@tanstack/react-query';
import { useCallback, useContext, useEffect, useState } from 'react';
import { PageHead } from '../pages/PageHead';
import { DepartmentTable, Panel } from '../attendance/Board';
import type { TodayView } from '../attendance/hrApi';
import { NumberTiles, rowsOf, ShareLine, TodayPeople, type Filter } from '../attendance/TodayPeople';
import { t } from '../i18n';
import { adminPath, canonicalPath } from '../routes';
import { managedOrg, setManagedOrg } from '../platform/manage';
import { navigate, onLinkClick } from '../shell/nav';
import { ActionBar, Alert, Button, EmptyState, IconButton, IconEdit, IconLayoutRing, IconRefresh, LoadingState, Tabs, TextField } from '../ui';
import { dateText } from '../ui/dates';
import { useRefreshOnReturn } from '../ui/useRefreshOnReturn';
import { AddPerson } from './AddPerson';
import type { Department, Overview as OverviewData } from './client';
import { PendingInvitations } from './Invitations';
import { ErrorBox, Modal, Status, tf, useAdmin } from './ui';
import '../superadmin/platform.css';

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

type Tab = 'departments' | 'people' | 'invites' | 'org';

/**
 * The organisation administrator's admin panel. It has the frame of the platform administrator's (superadmin/PlatformConsole.tsx):
 * the heading with its buttons, today's numbers, then tabs. Only the duties differ: here everything is about one organisation.
 */
export function Overview() {
  const { client, lang, report } = useAdmin();
  const queries = useContext(QueryClientContext); // absent in tests and labs without the app's data layer
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [data, setData] = useState<OverviewData | null>(null);
  const [today, setToday] = useState<TodayView | null>(null);
  const [depts, setDepts] = useState<Department[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [msg, setMsg] = useState('');
  const [tab, setTab] = useState<Tab>('departments');
  const [filter, setFilter] = useState<Filter>('all');
  const [dep, setDep] = useState<string | null | undefined>(undefined); // undefined = every department, null = people without one
  const [invited, setInvited] = useState(0);

  const load = useCallback(async () => {
    setErr(null);
    setBusy(true);
    try {
      const [o, d] = await Promise.all([client.overview(), client.today()]);
      setData(o);
      setToday(d);
      setLoadedAt(Date.now());
    } catch (e) {
      setErr(t(lang, report(e)));
    } finally {
      setBusy(false);
    }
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
      out.push({ id: 'kms', tone: 'danger', text: t(lang, d.kmsStatus === 'denied' ? 'admIssueKmsDenied' : 'admIssueKmsUnreachable'), to: 'encryption', link: t(lang, 'admEncryption') });
    }
    if (d.seatsLimit && d.users >= d.seatsLimit * SEATS_WARN) {
      out.push({ id: 'seats', tone: d.users >= d.seatsLimit ? 'danger' : 'warning', text: tf(lang, 'admIssueSeats', { used: d.users, limit: d.seatsLimit }), to: 'users', link: t(lang, 'admUsers') });
    }
    if (d.failedWebhooks7d) {
      out.push({ id: 'webhooks', tone: 'warning', text: tf(lang, 'admIssueWebhooks', { n: d.failedWebhooks7d }), to: 'integrations', link: t(lang, 'admIntegrations') });
    }
    return out;
  }

  const rows = today ? rowsOf(today.lists).filter((r) => dep === undefined || (r.departmentId ?? null) === dep) : [];
  const picked = dep === undefined ? undefined : today?.departments.find((d) => d.departmentId === dep);
  const openPeople = (f: Filter, d?: string | null) => {
    setFilter(f);
    setDep(d);
    setTab('people');
  };
  const changed = (notice = '') => {
    setMsg(notice);
    void load();
  };
  const nobody = today !== null && today.departments.length === 0;
  const empty = <EmptyState compact title={t(lang, 'hrNoPeople')} description={t(lang, 'hrNoPeopleHint')} />;
  const waiting = data?.pendingInvitations ?? 0;

  return (
    <section className="sa" aria-labelledby="sec-overview">
      <PageHead
        title={t(lang, 'shAdmin')}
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
            onInvited={(said) => {
              setInvited((n) => n + 1);
              changed(said);
            }}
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
      {data && today && (
        <>
          {issues(data).map((i) => (
            <Alert key={i.id} tone={i.tone}>
              <span data-testid={`ov-issue-${i.id}`}>{i.text}</span> <Go to={i.to}>{i.link}</Go>
            </Alert>
          ))}
          {nobody ? null : (
            <div className="day-top" data-testid="ov-totals">
              <ShareLine c={(tab === 'people' && picked) || today.totals} lang={lang} />
              <NumberTiles rows={tab === 'people' ? rows : rowsOf(today.lists)} lang={lang} value={tab === 'people' ? filter : null} onChange={(f) => openPeople(f, tab === 'people' ? dep : undefined)} />
            </div>
          )}
          <Tabs
            label={t(lang, 'shAdmin')}
            value={tab}
            onChange={(id) => setTab(id as Tab)}
            tabs={[
              { id: 'departments', label: t(lang, 'admDepartments'), panel: tab !== 'departments' ? null : nobody ? empty : (
                <Panel title={t(lang, 'admDepartments')} icon={<IconLayoutRing size={20} />} count={today.departments.length}>
                  <DepartmentTable rows={today.departments} totals={today.totals} lang={lang} onPick={(id) => openPeople('all', id)} />
                </Panel>
              ) },
              { id: 'people', label: t(lang, 'saTabToday'), panel: tab !== 'people' ? null : nobody ? empty : (
                <TodayPeople
                  key={String(dep)}
                  rows={rows}
                  lang={lang}
                  filter={filter}
                  tools={picked ? <Button size="sm" onClick={() => setDep(undefined)}>{t(lang, 'tsAllDepartments')}</Button> : undefined}
                />
              ) },
              { id: 'invites', label: t(lang, 'admPendingTitle'), count: waiting || undefined, panel: tab !== 'invites' ? null : waiting ? <PendingInvitations refreshKey={invited} /> : <EmptyState compact title={t(lang, 'admNoItems')} /> },
              { id: 'org', label: t(lang, 'shGroupOrg'), panel: tab !== 'org' ? null : (
                <dl className="stats">
                  <div className="stat"><dt>{t(lang, 'admUserCount')}</dt><dd>{data.users}</dd></div>
                  <div className="stat">
                    <dt>{t(lang, 'admSeats')}</dt>
                    <dd>{data.seatsLimit === null ? t(lang, 'admUnlimited') : `${data.users} / ${data.seatsLimit}`}</dd>
                    {data.seatsLimit ? <progress className="ov-meter" value={Math.min(data.users, data.seatsLimit)} max={data.seatsLimit} aria-hidden="true" /> : null}
                  </div>
                  <div className="stat"><dt>{t(lang, 'admMeetings30')}</dt><dd>{data.meetingsLast30d}</dd></div>
                  <div className="stat"><dt>{t(lang, 'admLiveMeetings')}</dt><dd data-testid="ov-live">{data.liveMeetings ?? 0}</dd></div>
                </dl>
              ) },
            ]}
          />
        </>
      )}
    </section>
  );
}
