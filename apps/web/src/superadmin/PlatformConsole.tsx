// The platform console (/platform): the super admin (PLATFORM_OWNER_SUBS) opens organisations with their first
// administrator, renames and suspends them (owner decision 2026-12-22, docs/adr/0008-account-model.md). Everybody else
// signs up as a personal account; the API refuses this console to them, the app only hides the link.
import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type NewPlatformOrg, type PlatformOrg } from '../api';
import { ApiError } from '../http';
import { t, type Key, type Lang } from '../i18n';
import { fmt } from '../admin/helpers';
import { dateText } from '../ui/dates';
import { setManagedOrg } from '../platform/manage';
import { hrPath } from '../routes';
import { AllToday } from './AllToday';
import './platform.css';
import { ActionBar, Alert, Badge, Button, Dialog, EmptyState, LoadingState, Stack, Tabs, TextField, useToast } from '../ui';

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

type Draft = { name: string; adminName: string; adminEmail: string; adminPassword: string };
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

export function PlatformConsole({ lang, getToken }: PlatformConsoleProps) {
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const orgs = useQuery({ queryKey: ORGS_KEY, queryFn: async () => (await api.platformOrgs(await getToken())).items, retry: false });
  const [tab, setTab] = useState(() => (location.hash === '#today' ? 'today' : 'orgs'));
  const manage = (o: { slug: string; name: string }) => {
    setManagedOrg(o);
    location.assign(hrPath()); // a fresh page, so nothing of another organisation stays in a cache
  };
  const date = (iso: string) => dateText(lang, new Date(iso));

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
      <div className="table-wrap">
        <table className="data sa-orgs" data-testid="sa-orgs">
          <thead>
            <tr>
              <th scope="col">{t(lang, 'saColName')}</th>
              <th scope="col">{t(lang, 'saColMembers')}</th>
              <th scope="col">{t(lang, 'saColCreated')}</th>
              <th scope="col">{t(lang, 'saColStatus')}</th>
              <th scope="col">
                <span className="sa-sr">{t(lang, 'saOpen')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {orgs.data.map((o) => (
              <tr key={o.id} data-testid="sa-org-row">
                <td className="sa__name">{o.name}</td>
                <td data-label={t(lang, 'saColMembers')}>{o.members}</td>
                <td data-label={t(lang, 'saColCreated')}>{date(o.createdAt)}</td>
                <td data-label={t(lang, 'saColStatus')}>
                  <Badge tone={o.suspended ? 'warning' : 'success'} dot>
                    {t(lang, o.suspended ? 'saSuspended' : 'saActive')}
                  </Badge>
                </td>
                <td className="sa__open">
                  <Button size="sm" variant="primary" onClick={() => manage(o)} aria-label={`${t(lang, 'saManage')}: ${o.name}`} data-testid="sa-manage">
                    {t(lang, 'saManage')}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setOpenId(o.id)} aria-label={`${t(lang, 'saOpen')}: ${o.name}`}>
                    {t(lang, 'saOpen')}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );

  return (
    <main className="sa" id="main" tabIndex={-1} data-testid="platform-console">
      <header className="sa__head">
        <div>
          <h1 className="sa__title">{t(lang, 'saTitle')}</h1>
          <p className="muted">{t(lang, 'saLead')}</p>
        </div>
        <Button variant="primary" onClick={() => setCreating(true)} data-testid="sa-new">
          {t(lang, 'saNew')}
        </Button>
      </header>

      <Tabs
        label={t(lang, 'saNav')}
        value={tab}
        onChange={(id) => {
          setTab(id);
          history.replaceState(history.state, '', id === 'today' ? '#today' : location.pathname);
        }}
        tabs={[
          { id: 'orgs', label: t(lang, 'saTabOrgs'), panel: tab === 'orgs' ? list() : null },
          { id: 'today', label: t(lang, 'saTabToday'), panel: tab === 'today' ? <AllToday lang={lang} getToken={getToken} onManage={manage} /> : null },
        ]}
      />

      <NewOrgDialog lang={lang} open={creating} onClose={() => setCreating(false)} getToken={getToken} />
      {openId ? <OrgDetailDialog lang={lang} id={openId} onClose={() => setOpenId(null)} getToken={getToken} /> : null}
    </main>
  );
}

function NewOrgDialog({ lang, open, onClose, getToken }: { lang: Lang; open: boolean; onClose: () => void; getToken: () => Promise<string> }) {
  const empty: Draft = { name: '', adminName: '', adminEmail: '', adminPassword: '' };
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
  const field = (k: keyof Draft) => ({
    value: d[k],
    onChange: (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value }),
    error: errors[k] ? t(lang, errors[k]!) : undefined,
  });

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
          <TextField label={t(lang, 'saFormName')} autoComplete="organization" maxLength={120} data-testid="sa-name" {...field('name')} />
          <h3 className="sa__sub">{t(lang, 'saFormAdmin')}</h3>
          <TextField label={t(lang, 'saFormAdminName')} autoComplete="off" maxLength={120} data-testid="sa-admin-name" {...field('adminName')} />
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
  const o = detail.data;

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
            <dt>{t(lang, 'saDetailSlug')}</dt>
            <dd>
              <code>{o.slug}</code>
            </dd>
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
            <Button type="submit" disabled={name.trim().length < 2 || name.trim() === o.name} loading={update.isPending && update.variables?.name !== undefined}>
              {t(lang, 'saRename')}
            </Button>
          </form>
          <h3 className="sa__sub">{t(lang, 'saDetailAdmins')}</h3>
          <ul className="sa__admins">
            {o.adminList.map((a) => (
              <li key={a.email}>
                <span className="sa__admin-name">{a.name}</span> <span className="muted">{a.email}</span> {a.owner ? <Badge>{t(lang, 'saDetailOwner')}</Badge> : null}{' '}
                {a.disabled ? <Badge tone="warning">{t(lang, 'saDetailDisabled')}</Badge> : null}
              </li>
            ))}
          </ul>
          {o.suspended ? (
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
