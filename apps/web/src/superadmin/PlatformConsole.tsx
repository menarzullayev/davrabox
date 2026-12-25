// The platform console (/platform): the super admin (PLATFORM_OWNER_SUBS) opens organisations with their first
// administrator, renames and suspends them (owner decision 2026-12-22, docs/adr/0008-account-model.md). Everybody else
// signs up as a personal account; the API refuses this console to them, the app only hides the link.
import { useEffect, useLayoutEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type NewPlatformOrg, type Plan, type PlatformOrg } from '../api';
import { ApiError } from '../http';
import { t, type Key, type Lang } from '../i18n';
import { fmt } from '../admin/helpers';
import { dateText } from '../ui/dates';
import { setManagedOrg } from '../platform/manage';
import { hrPath } from '../routes';
import { useShellSlot } from '../shell/AppShell';
import { navigate, onLinkClick, useLocationPath } from '../shell/nav';
import { PageHead } from '../pages/PageHead';
import type { Filter } from '../attendance/TodayPeople';
import { Accounts, useSetPlan } from './Accounts';
import { Requests, useOrgRequests } from './Requests';
import { AllNumbers, AllPeople } from './AllToday';
import { OrgsTable } from './OrgsTable';
import './platform.css';
import { ActionBar, Alert, Badge, Button, Dialog, EmptyState, LoadingState, Segmented, Select, Stack, Tabs, TextField, useToast, IconPlus, IconRefresh } from '../ui';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ORGS_KEY = ['platform', 'orgs'] as const;

export interface PlatformConsoleProps {
  lang: Lang;
  /** A fresh access token (refreshed when needed). */
  getToken: () => Promise<string>;
}

const tf = (lang: Lang, key: Key, values: Record<string, string>) => fmt(t(lang, key), values);

/** The message key for a refused create or update (the API's stable `code`, else the status). */
export function platformErrorKey(e: unknown): Key {
  if (e instanceof ApiError) {
    if (e.code === 'email_taken' || e.status === 409) return 'saErrTaken';
    if (e.code === 'weak_password') return 'saErrWeak';
    if (e.status === 403) return 'saNotAllowed';
  }
  return 'saErrGeneric';
}

type AdminDraft = { adminName: string; adminEmail: string; adminPassword: string };
type Draft = AdminDraft & { name: string };
const NO_ADMIN: AdminDraft = { adminName: '', adminEmail: '', adminPassword: '' };
type DraftErrors = Partial<Record<keyof Draft, Key>>;

/** Checks the form the way the API does, so most mistakes are shown before anything is sent. */
export function validateDraft(d: Draft): DraftErrors {
  const e: DraftErrors = {};
  if (d.name.trim().length < 2) e.name = 'saErrName';
  if (!d.adminName.trim()) e.adminName = 'saErrAdminName';
  if (!EMAIL_RE.test(d.adminEmail.trim())) e.adminEmail = 'saErrEmail';
  if (d.adminPassword.length < 12 || d.adminPassword.toLowerCase() === d.adminEmail.trim().toLowerCase()) e.adminPassword = 'saErrPassword';
  return e;
}

/** Who an administrator is and how they sign in for the first time: the same fields for a new organisation and an existing one. */
function AdminFields({ lang, value, errors, onChange }: { lang: Lang; value: AdminDraft; errors: DraftErrors; onChange: (p: Partial<AdminDraft>) => void }) {
  const field = (k: keyof AdminDraft) => ({
    value: value[k],
    onChange: (e: { target: { value: string } }) => onChange({ [k]: e.target.value }),
    error: errors[k] ? t(lang, errors[k]!) : undefined,
  });
  return (
    <>
      <TextField label={t(lang, 'saFormAdminName')} autoComplete="off" maxLength={80} data-testid="sa-admin-name" {...field('adminName')} />
      <TextField label={t(lang, 'saFormLogin')} type="email" autoComplete="off" maxLength={254} data-testid="sa-admin-email" {...field('adminEmail')} />
      <TextField
        label={t(lang, 'saFormPassword')}
        type="password"
        autoComplete="new-password"
        maxLength={128}
        hint={t(lang, 'saFormPasswordHint')}
        data-testid="sa-admin-password"
        {...field('adminPassword')}
      />
    </>
  );
}

/** One more administrator for an organisation that already exists. */
function AddAdmin({ lang, id, getToken, onDone, onCancel }: { lang: Lang; id: string; getToken: () => Promise<string>; onDone: () => void; onCancel: () => void }) {
  const [d, setD] = useState<AdminDraft>(NO_ADMIN);
  const [errors, setErrors] = useState<DraftErrors>({});
  const add = useMutation({
    mutationFn: async () => api.platformAddAdmin(await getToken(), id, { adminName: d.adminName.trim(), adminEmail: d.adminEmail.trim(), adminPassword: d.adminPassword, lang }),
    onSuccess: onDone,
  });
  return (
    <form
      noValidate
      data-testid="sa-admin-form"
      onSubmit={(e) => {
        e.preventDefault();
        const { name: _name, ...found } = validateDraft({ ...d, name: '' });
        setErrors(found);
        if (!Object.keys(found).length) add.mutate();
      }}
    >
      <Stack>
        {add.isError ? <Alert tone="danger">{t(lang, platformErrorKey(add.error))}</Alert> : null}
        <AdminFields lang={lang} value={d} errors={errors} onChange={(p) => setD({ ...d, ...p })} />
        <ActionBar>
          <Button variant="secondary" onClick={onCancel} disabled={add.isPending}>{t(lang, 'saCancel')}</Button>
          <Button variant="primary" type="submit" loading={add.isPending} data-testid="sa-admin-save">{t(lang, 'saAddAdmin')}</Button>
        </ActionBar>
      </Stack>
    </form>
  );
}

export function PlatformConsole({ lang, getToken }: PlatformConsoleProps) {
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const orgs = useQuery({ queryKey: ORGS_KEY, queryFn: async () => (await api.platformOrgs(await getToken())).items, retry: false });
  const today = useQuery({ queryKey: ['platform', 'today'], queryFn: async () => api.platformToday(await getToken()), retry: false, enabled: orgs.isSuccess && orgs.data.length > 0 });
  // The address names the page and the tab. Personal accounts and requests are pages of their own, each with a row in the side
  // panel; the admin panel itself has the organisations and today's people.
  const { path, hash } = useLocationPath();
  const [tab, setTab] = useState('orgs');
  useLayoutEffect(() => setTab(['today', 'accounts', 'requests'].find((x) => hash === `#${x}`) ?? 'orgs'), [hash]);
  const page = tab === 'accounts' || tab === 'requests' ? tab : '';
  const { report } = useShellSlot();
  useEffect(() => report?.(`platform:${tab}`), [report, tab]);
  const waiting = useOrgRequests(getToken, orgs.isSuccess).data?.waiting ?? 0;
  const pickTab = (id: string) => {
    setTab(id);
    navigate(id === 'orgs' ? path : `${path}#${id}`, { replace: true });
  };
  // The numbers above the tabs filter the table of people: all organisations, or the one chosen there.
  const [org, setOrg] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const manage = (o: { slug: string; name: string }) => {
    setManagedOrg(o);
    location.assign(hrPath()); // a fresh page, so nothing of another organisation stays in a cache
  };
  const list = () =>
    orgs.isPending ? (
      <LoadingState label={t(lang, 'saLoading')} />
    ) : orgs.isError ? (
      <Alert tone="danger" title={t(lang, orgs.error instanceof ApiError && orgs.error.status === 403 ? 'saNotAllowed' : 'saLoadFailed')}>
        <Button onClick={() => void orgs.refetch()}>{t(lang, 'saRetry')}</Button>
      </Alert>
    ) : orgs.data.length === 0 ? (
      <EmptyState title={t(lang, 'saEmpty')} />
    ) : (
      <OrgsTable lang={lang} orgs={orgs.data} today={today.data?.items} onManage={manage} onDetail={setOpenId} />
    );
  const newOrg = (
    <Button variant="primary" icon={<IconPlus size={18} />} onClick={() => setCreating(true)} data-testid="sa-new">
      {t(lang, 'saNew')}
    </Button>
  );
  const people = () => (today.data ? <AllPeople lang={lang} items={today.data.items} org={org} onOrg={setOrg} filter={filter} /> : today.isError ? null : <LoadingState label={t(lang, 'saLoading')} />);

  return (
    <main className="sa" id="main" tabIndex={-1} data-testid="platform-console">
      {/* Phones have no side panel: the pages of its "Platform" group are this picker, as in HR and administration. */}
      <div className="adm-picker" data-testid="platform-picker">
        <Select label={t(lang, 'shAdmin')} value={page} onChange={(e) => navigate(e.target.value ? `${path}#${e.target.value}` : path)}>
          <option value="">{t(lang, 'shAdmin')}</option>
          <option value="accounts">{t(lang, 'saTabAccounts')}</option>
          <option value="requests">{t(lang, 'saTabRequests')}</option>
        </Select>
      </div>
      {page === 'accounts' ? (
        <>
          <PageHead title={t(lang, 'saTabAccounts')} lead={t(lang, 'saAccountsLead')} />
          <Accounts lang={lang} getToken={getToken} />
        </>
      ) : page === 'requests' ? (
        <>
          <PageHead title={t(lang, 'saTabRequests')} lead={t(lang, 'saRequestsLead')} actions={newOrg} />
          <Requests lang={lang} getToken={getToken} />
        </>
      ) : (
        <>
      <PageHead
        title={t(lang, 'shAdmin')}
        lead={today.data ? `${t(lang, 'saTodayAll')}, ${dateText(lang, new Date(`${today.data.date}T00:00:00Z`), { timeZone: 'UTC' })}` : ' '}
        actions={<ActionBar context="header">
          <Button
            variant="secondary"
            icon={<IconRefresh size={18} />}
            loading={today.isFetching}
            onClick={() => {
              void orgs.refetch();
              void today.refetch();
            }}
          >
            {t(lang, 'hrRefresh')}
          </Button>
          {newOrg}
        </ActionBar>}
      />

      {waiting ? (
        <Alert tone="info">
          {tf(lang, 'saRequestsWaiting', { n: String(waiting) })} <a href={`${path}#requests`} onClick={(e) => onLinkClick(e, `${path}#requests`)} data-testid="sa-requests-waiting">{t(lang, 'saRequestsSee')}</a>
        </Alert>
      ) : null}

      {today.isError ? (
        <Alert tone="danger" title={t(lang, 'saTodayFailed')}>
          <Button onClick={() => void today.refetch()}>{t(lang, 'saRetry')}</Button>
        </Alert>
      ) : null}
      {today.data && orgs.data ? (
        <AllNumbers
          lang={lang}
          items={today.data.items}
          org={tab === 'today' ? org : ''}
          filter={tab === 'today' ? filter : null}
          onFilter={(f) => {
            if (tab !== 'today') {
              setOrg('');
              pickTab('today');
            }
            setFilter(f);
          }}
        />
      ) : null}

      <Tabs
        label={t(lang, 'shAdmin')}
        value={tab}
        onChange={pickTab}
        tabs={[
          { id: 'orgs', label: t(lang, 'saTabOrgs'), panel: tab === 'orgs' ? list() : null },
          { id: 'today', label: t(lang, 'saTabToday'), panel: tab === 'today' ? people() : null },
        ]}
      />
        </>
      )}

      <NewOrgDialog lang={lang} open={creating} onClose={() => setCreating(false)} getToken={getToken} />
      {openId ? <OrgDetailDialog lang={lang} id={openId} onClose={() => setOpenId(null)} getToken={getToken} /> : null}
    </main>
  );
}

function NewOrgDialog({ lang, open, onClose, getToken }: { lang: Lang; open: boolean; onClose: () => void; getToken: () => Promise<string> }) {
  const empty: Draft = { name: '', ...NO_ADMIN };
  const [d, setD] = useState<Draft>(empty);
  const [errors, setErrors] = useState<DraftErrors>({});
  const qc = useQueryClient();
  const toast = useToast();
  const create = useMutation({
    mutationFn: async (body: NewPlatformOrg) => api.platformCreateOrg(await getToken(), body),
    onSuccess: (org: PlatformOrg) => {
      void qc.invalidateQueries({ queryKey: ORGS_KEY });
      toast({ tone: 'success', title: tf(lang, 'saCreated', { name: org.name }) });
      setD(empty);
      setErrors({});
      onClose();
    },
  });
  // A dialog opened again starts clean (the password typed last time is not kept around).
  useEffect(() => {
    if (open) create.reset();
  }, [open]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const found = validateDraft(d);
    setErrors(found);
    if (Object.keys(found).length) return;
    create.mutate({ name: d.name.trim(), adminName: d.adminName.trim(), adminEmail: d.adminEmail.trim(), adminPassword: d.adminPassword, lang });
  };
  return (
    <Dialog
      open={open}
      onClose={() => (create.isPending ? undefined : onClose())}
      title={t(lang, 'saNew')}
      closeLabel={t(lang, 'uiClose')}
      dismissOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose} disabled={create.isPending}>
            {t(lang, 'saCancel')}
          </Button>
          <Button variant="primary" type="submit" form="sa-new-form" loading={create.isPending} data-testid="sa-create">
            {t(lang, 'saCreate')}
          </Button>
        </>
      }
    >
      <form id="sa-new-form" onSubmit={submit} noValidate>
        <Stack>
          {create.isError ? <Alert tone="danger">{t(lang, platformErrorKey(create.error))}</Alert> : null}
          <TextField label={t(lang, 'saFormName')} autoComplete="organization" maxLength={120} data-testid="sa-name" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} error={errors.name ? t(lang, errors.name) : undefined} />
          <h3 className="sa__sub">{t(lang, 'saFormAdmin')}</h3>
          <AdminFields lang={lang} value={d} errors={errors} onChange={(p) => setD({ ...d, ...p })} />
        </Stack>
      </form>
    </Dialog>
  );
}

function OrgDetailDialog({ lang, id, onClose, getToken }: { lang: Lang; id: string; onClose: () => void; getToken: () => Promise<string> }) {
  const qc = useQueryClient();
  const detail = useQuery({ queryKey: ['platform', 'org', id], queryFn: async () => api.platformOrg(await getToken(), id), retry: false });
  const [name, setName] = useState('');
  const [asking, setAsking] = useState(false);
  const [adding, setAdding] = useState(false);
  const toast = useToast();
  useEffect(() => {
    if (detail.data) setName(detail.data.name);
  }, [detail.data]);
  const update = useMutation({
    mutationFn: async (patch: { name?: string; suspended?: boolean }) => api.platformUpdateOrg(await getToken(), id, patch),
    onSuccess: () => {
      setAsking(false);
      void qc.invalidateQueries({ queryKey: ['platform'] });
    },
  });
  const setPlan = useSetPlan(lang, getToken);
  const o = detail.data;
  const plan = setPlan.isPending ? setPlan.variables.plan : o?.plan ?? 'standard';

  return (
    <Dialog open onClose={onClose} title={o?.name ?? t(lang, 'saLoading')} closeLabel={t(lang, 'uiClose')}>
      {detail.isPending ? (
        <LoadingState label={t(lang, 'saLoading')} />
      ) : detail.isError || !o ? (
        <Alert tone="danger">{t(lang, 'saLoadFailed')}</Alert>
      ) : (
        <Stack data-testid="sa-detail">
          {update.isError ? <Alert tone="danger">{t(lang, platformErrorKey(update.error))}</Alert> : null}
          <dl className="sa__facts">
            <dt>{t(lang, 'saColMembers')}</dt>
            <dd>{o.members}</dd>
            <dt>{t(lang, 'saColStatus')}</dt>
            <dd>
              <Badge tone={o.suspended ? 'warning' : 'success'} dot>
                {t(lang, o.suspended ? 'saSuspended' : 'saActive')}
              </Badge>
            </dd>
          </dl>
          <form
            className="sa__rename"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim().length >= 2 && name.trim() !== o.name) update.mutate({ name: name.trim() });
            }}
          >
            <TextField label={t(lang, 'saFormName')} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} data-testid="sa-rename" />
            {/* Nothing to save until the name differs. */}
            {name.trim() !== o.name && (
              <Button type="submit" variant="primary" disabled={name.trim().length < 2} loading={update.isPending && update.variables?.name !== undefined} data-testid="sa-rename-save">
                {t(lang, 'saRename')}
              </Button>
            )}
          </form>
          <div className="sa__plan">
            <h3 className="sa__sub">{t(lang, 'saPlan')}</h3>
            <Segmented
              label={t(lang, 'saPlan')}
              value={plan}
              onChange={(v) => v !== plan && !setPlan.isPending && setPlan.mutate({ id, name: o.name, plan: v })}
              options={[{ id: 'standard' as Plan, label: t(lang, 'saPlanStd') }, { id: 'max' as Plan, label: t(lang, 'saPlanMax') }]}
            />
            <p className="muted">{t(lang, plan === 'max' ? 'saPlanMaxNote' : 'saPlanStdNote')}</p>
          </div>
          <div className="sa__admins-head">
            <h3 className="sa__sub">{t(lang, 'saDetailAdmins')}</h3>
            {adding ? null : <Button size="sm" variant="secondary" icon={<IconPlus size={16} />} onClick={() => setAdding(true)} data-testid="sa-admin-add">{t(lang, 'saAddAdmin')}</Button>}
          </div>
          {o.adminList.length === 0 && !adding ? <p className="muted">{t(lang, 'saNoAdmins')}</p> : null}
          {o.adminList.length > 0 ? (
            <ul className="sa__admins">
              {o.adminList.map((a) => (
                <li key={a.email} data-testid="sa-admin">
                  <span className="sa__admin-name">{a.name}</span>
                  {a.owner ? <Badge>{t(lang, 'saDetailOwner')}</Badge> : null}
                  {a.disabled ? <Badge tone="warning">{t(lang, 'saDetailDisabled')}</Badge> : null}
                  <span className="muted sa__admin-mail">{a.email}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {adding ? (
            <AddAdmin
              lang={lang}
              id={id}
              getToken={getToken}
              onCancel={() => setAdding(false)}
              onDone={() => {
                setAdding(false);
                toast({ tone: 'success', title: t(lang, 'saAdminAdded') });
                void qc.invalidateQueries({ queryKey: ['platform'] });
              }}
            />
          ) : null}
          {adding ? null : o.suspended ? (
            <ActionBar align="start">
              <Button variant="primary" onClick={() => update.mutate({ suspended: false })} loading={update.isPending} data-testid="sa-resume">
                {t(lang, 'saResume')}
              </Button>
            </ActionBar>
          ) : asking ? (
            <Alert tone="warning">
              <p>{tf(lang, 'saSuspendAsk', { name: o.name })}</p>
              <ActionBar align="start" className="sa__confirm">
                <Button variant="secondary" onClick={() => setAsking(false)}>{t(lang, 'saCancel')}</Button>
                <Button variant="danger" onClick={() => update.mutate({ suspended: true })} loading={update.isPending} data-testid="sa-suspend-confirm">
                  {t(lang, 'saSuspend')}
                </Button>
              </ActionBar>
            </Alert>
          ) : (
            <ActionBar align="start">
              <Button variant="danger-ghost" onClick={() => setAsking(true)} data-testid="sa-suspend">
                {t(lang, 'saSuspend')}
              </Button>
            </ActionBar>
          )}
        </Stack>
      )}
    </Dialog>
  );
}
