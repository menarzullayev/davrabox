import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useShellSlot } from '../shell/AppShell';
import type { User } from 'oidc-client-ts';
import { freshToken } from '../auth';
import { t, type Lang } from '../i18n';
import { Avatar, Button, Select, IconSettings, IconChat, IconChevronLeft, IconLayoutGrid, IconLayoutRing, IconLink, IconLock, IconLogout, IconShield, IconShieldCheck, IconUsers, Logo } from '../ui';
import { AssistantLog } from './AssistantLog';
import { Audit } from './Audit';
import { createAdminClient, type AdminClient } from './client';
import { Departments } from './Departments';
import { Encryption } from './Encryption';
import { Integrations } from './Integrations';
import { Overview } from './Overview';
import { Policies } from './Policies';
import { Privacy } from './Privacy';
import { Users } from './Users';
import { AdminCtx, makeReport } from './ui';
import './admin.css';
import { OrgSettings } from '../settings/OrgSettings';
import { api } from '../api';

/** The organization's "My settings" defaults and locks (admin section "Meeting settings"). */
const orgSettingsApi = {
  load: async () => api.orgSettings(await freshToken()),
  save: async (patch: Record<string, unknown>) => api.saveOrgSettings(await freshToken(), patch),
};

const SECTIONS = ['overview', 'users', 'departments', 'policies', 'audit', 'integrations', 'encryption', 'privacy', 'settings', 'assistant'] as const;
type Section = (typeof SECTIONS)[number];
/** The menu in three short groups (owner request: clearer than one long list). Every section is in exactly one. */
export const GROUPS = [
  { label: 'admGroupOrg', sections: ['overview', 'users', 'departments', 'settings'] },
  { label: 'admGroupSecurity', sections: ['policies', 'audit', 'privacy'] },
  // Keys and connected systems are the IT department's business, so they wait at the bottom (owner request 2026-12-09).
  { label: 'admGroupSetup', sections: ['integrations', 'encryption', 'assistant'] },
] as const satisfies ReadonlyArray<{ label: string; sections: readonly Section[] }>;
const ICON = {
  overview: IconLayoutGrid,
  users: IconUsers,
  departments: IconLayoutRing,
  policies: IconShield,
  integrations: IconLink,
  audit: IconShieldCheck,
  encryption: IconLock,
  privacy: IconShield,
  settings: IconSettings,
  assistant: IconChat,
} as const;
const LABEL = {
  overview: 'admOverview',
  users: 'admUsers',
  departments: 'admDepartments',
  policies: 'admPolicies',
  integrations: 'admIntegrations',
  audit: 'admAudit',
  encryption: 'admEncryption',
  privacy: 'admPrivacy',
  settings: 'msAdminTitle',
  assistant: 'admAssistant',
} as const;

/** A section named in the address (#users, #policies: links from the home "Get started" card), else the overview. */
export function sectionFromHash(hash: string): Section {
  const h = hash.replace(/^#/, '');
  return (SECTIONS as readonly string[]).includes(h) && h !== 'assistant' ? (h as Section) : 'overview';
}

export function AdminApp({ lang, langPicker, user, onSignOut, client: injected }: { lang: Lang; langPicker: ReactNode; user: User; onSignOut: () => void; client?: AdminClient }) {
  const [section, setSection] = useState<Section>(() => sectionFromHash(typeof location === 'undefined' ? '' : location.hash));
  const [forbidden, setForbidden] = useState(false);
  // Inside the signed-in shell the section list lives in the left panel (owner decision 1) and the shell has the header.
  const shell = useShellSlot();
  useEffect(() => {
    // pushState below gives every section its own history entry, so the browser Back button returns to the previous one.
    const on = () => setSection(sectionFromHash(location.hash));
    window.addEventListener('hashchange', on);
    window.addEventListener('popstate', on);
    return () => {
      window.removeEventListener('hashchange', on);
      window.removeEventListener('popstate', on);
    };
  }, []);
  const pick = (s: Section) => {
    setSection(s);
    if (shell.inShell && location.hash !== `#${s}`) history.pushState({}, document.title, `/admin#${s}`);
  };
  // `client` is injected only by the admin lab (fake data for the demo clips); the product always talks to the API.
  const client = useMemo(() => injected ?? createAdminClient(freshToken), [injected]);
  const report = useMemo(() => makeReport(() => setForbidden(true)), []);
  const me = user.profile.email?.toLowerCase();
  const ctx = useMemo(() => ({ client, lang, report, me }), [client, lang, report, me]);
  // The "Assistant conversations" section exists for the platform owner only (decision 5d); the API enforces it too.
  const [owner, setOwner] = useState(false);
  useEffect(() => {
    let live = true;
    client.assistantOwner().then(
      (r) => live && setOwner(r.owner === true),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [client]);
  const sections = SECTIONS.filter((s) => s !== 'assistant' || owner);

  const who = user.profile.name ?? user.profile.email ?? '';
  const header = (
    <header className="adm-top">
      <div className="adm-brand">
        <Logo height={26} />
        <h1 className="adm-badge">{t(lang, 'admTitle')}</h1>
      </div>
      <div className="adm-top__right">
        <a href="/" className="adm-back">
          <IconChevronLeft size={16} />
          {t(lang, 'admBack')}
        </a>
        {langPicker}
        <span className="adm-who">
          <Avatar name={who || '?'} id={user.profile.sub} size={28} decorative />
          <span className="adm-who__name">{who}</span>
        </span>
        <Button variant="ghost" size="sm" icon={<IconLogout size={16} />} onClick={onSignOut}>{t(lang, 'signOut')}</Button>
      </div>
    </header>
  );

  if (forbidden) {
    return (
      <main className={shell.inShell ? 'adm adm--embedded' : 'adm'}>
        {shell.inShell ? null : header}
        <section className="noaccess" data-testid="admin-no-access">
          <h2 className="sec-title" role="alert">{t(lang, 'admNoAccessTitle')}</h2>
          <p>{t(lang, 'admNoAccessBody')}</p>
        </section>
      </main>
    );
  }

  const item = (s: Section) => {
    const Icon = ICON[s];
    return (
      <li key={s}>
        <Button type="button" variant="ghost" aria-current={section === s ? 'page' : undefined} data-active={section === s ? '' : undefined} onClick={() => pick(s)}>
          <Icon size={18} />
          <span>{t(lang, LABEL[s])}</span>
        </Button>
      </li>
    );
  };
  const visible = GROUPS.map((g) => ({ ...g, items: g.sections.filter((s) => (sections as readonly Section[]).includes(s)) })).filter((g) => g.items.length > 0);
  const nav = (
    <nav aria-label={t(lang, 'admNav')} className="adm-nav">
      {visible.map((g) => (
        <div className="adm-nav__group" key={g.label}>
          <p className="adm-nav__title" id={`adm-g-${g.label}`}>
            {t(lang, g.label)}
          </p>
          <ul aria-labelledby={`adm-g-${g.label}`}>{g.items.map(item)}</ul>
        </div>
      ))}
    </nav>
  );
  const content = (
          <div className="adm-content">
            {section === 'overview' && <Overview />}
            {section === 'users' && <Users />}
            {section === 'departments' && <Departments />}
            {section === 'policies' && <Policies />}
            {section === 'integrations' && <Integrations />}
            {section === 'audit' && <Audit />}
            {section === 'encryption' && <Encryption />}
            {section === 'privacy' && <Privacy />}
            {section === 'settings' && <OrgSettings lang={lang} api={orgSettingsApi} />}
            {section === 'assistant' && owner && <AssistantLog />}
          </div>
  );

  if (shell.inShell) {
    return (
      <AdminCtx.Provider value={ctx}>
        <main id="hm-main" className="adm adm--embedded" tabIndex={-1}>
          {shell.adminNav ? createPortal(nav, shell.adminNav) : null}
          <div className="adm-picker" data-testid="admin-section-picker">
            <Select label={t(lang, 'admNav')} value={section} onChange={(e) => pick(e.target.value as Section)}>
              {visible.map((g) => (
                <optgroup key={g.label} label={t(lang, g.label)}>
                  {g.items.map((s) => (
                    <option key={s} value={s}>
                      {t(lang, LABEL[s])}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </div>
          {content}
        </main>
      </AdminCtx.Provider>
    );
  }
  return (
    <AdminCtx.Provider value={ctx}>
      <main className="adm">
        {header}
        <div className="adm-body">
          {nav}
          {content}
        </div>
      </main>
    </AdminCtx.Provider>
  );
}
