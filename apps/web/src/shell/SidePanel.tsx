import { useEffect, type ReactNode } from 'react';
import { groupsFor, HR_ITEM, MINE, type HrSection } from '../attendance/sections';
import type { HrAccess } from '../attendance/hrApi';
import { t, type Key, type Lang } from '../i18n';
import { adminPath, hrPath, type AppRoute } from '../routes';
import { Badge, IconChat, IconChevronDown, IconChevronLeft, IconHelp, IconLayoutGrid, IconLink, IconLock, IconMail, IconSettings, IconShieldCheck, IconUsers, Select, type IconComponent } from '../ui';
import { NavLink } from './NavLink';
import { navigate } from './nav';
import { OrgName } from './OrgBar';
import { PLATFORM_PATH } from './platform-owner';

interface Row {
  /** The page as it reports itself: "hr:today", "admin:audit", "platform:accounts". */
  id: string;
  label: Key;
  icon: IconComponent;
  href: string;
  testId: string;
}
interface RowGroup {
  id: string;
  title?: Key;
  rows: Row[];
  /** Behind one more row, open while one of them is the current page. */
  rare?: Row[];
}

/**
 * The way into the admin panel, for administrators only (owner request 2026-12-25): the platform administrator's covers every
 * organisation, an organisation administrator's their own. null = this person has none.
 */
export function adminHome(isAdmin: boolean, platform: boolean): string | null {
  return platform ? PLATFORM_PATH : isAdmin ? adminPath() : null;
}

const hr = (s: HrSection): Row => ({ id: `hr:${s}`, label: HR_ITEM[s].label, icon: HR_ITEM[s].icon, href: hrPath(s), testId: `hr-nav-${s}` });
const admin = (id: string, label: Key, icon: IconComponent, section = id): Row => ({ id: `admin:${id}`, label, icon, href: adminPath(section), testId: `admin-${id}` });
const platformRow = (id: string, label: Key, icon: IconComponent): Row => ({ id: `platform:${id}`, label, icon, href: `${PLATFORM_PATH}#${id}`, testId: `platform-${id}` });

/** Every page of the admin panel, in the order of its side panel (owner request 2026-12-25: a place of its own, for administrators only). */
export function adminGroups(platform: boolean): RowGroup[] {
  return [
    { id: 'home', rows: [platform ? { ...platformRow('orgs', 'admOverview', IconLayoutGrid), href: PLATFORM_PATH, testId: 'platform-link' } : { ...admin('overview', 'admOverview', IconLayoutGrid, ''), testId: 'admin-link' }] },
    { id: 'team', title: 'hrGroupTeam', rows: (['today', 'team', 'records', 'timesheet', 'roster'] as const).map(hr) },
    { id: 'staff', title: 'hrGroupStaff', rows: (['orders', 'files', 'people', 'departments'] as const).map(hr) },
    {
      id: 'setup',
      title: 'hrGroupSetup',
      rows: [hr('settings'), admin('settings', 'shOrgSettings', IconSettings)],
      rare: [
        hr('shifts'),
        // The platform administrator's first page is all organisations; the opened one's own summary is here.
        ...(platform ? [admin('overview', 'shGroupOrg', IconLayoutGrid, '')] : []),
        admin('audit', 'admAudit', IconShieldCheck),
        admin('integrations', 'admIntegrations', IconLink),
        admin('encryption', 'admEncryption', IconLock),
      ],
    },
    ...(platform ? [{ id: 'platform', title: 'saNav' as Key, rows: [platformRow('accounts', 'saTabAccounts', IconUsers), platformRow('requests', 'saTabRequests', IconMail), admin('assistant', 'admAssistant', IconChat)] }] : []),
  ];
}

/** "platform:today" is a tab of the platform's first page. */
const pageOf = (here: string) => (here === 'platform:today' ? 'platform:orgs' : here);
const rowsOf = (platform: boolean) => adminGroups(platform).flatMap((g) => [...g.rows, ...(g.rare ?? [])]);

/**
 * The page that is open: what the address names, else what the page reported. Behind the choice of an organisation no page is
 * there to report, and the panel and the phone's picker still say where the person is.
 */
export function pageAt(route: AppRoute, reported: string, first: HrSection): string {
  if (route.kind === 'hr') return route.section in HR_ITEM ? `hr:${route.section}` : reported.startsWith('hr:') ? reported : `hr:${first}`;
  const named = route.kind === 'admin' ? `admin:${route.section || 'overview'}` : '';
  return rowsOf(true).some((r) => r.id === named) ? named : reported;
}

/** What the open page is called in the panel, for the title of the browser tab. */
export function pageLabel(here: string, platform: boolean): Key | undefined {
  return HR_ITEM[here.slice('hr:'.length) as HrSection]?.label ?? rowsOf(platform).find((r) => r.id === pageOf(here))?.label;
}

/** Requests waiting for this person's decision. */
export const waitingBadge = (n?: number) => (n ? <Badge tone="warning">{n}</Badge> : undefined);

function Rows({ lang, rows, here, pending }: { lang: Lang; rows: Row[]; here: string; pending?: number }) {
  return (
    <>
      {rows.map((r) => (
        <li key={r.id}>
          <NavLink href={r.href} label={t(lang, r.label)} icon={r.icon} current={pageOf(here) === r.id} testId={r.testId} badge={r.id === 'hr:team' ? waitingBadge(pending) : undefined} />
        </li>
      ))}
    </>
  );
}

function Group({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <div className="sh-g">
      <p className="sh-group" id={`sh-g-${id}`}>{title}</p>
      <ul className="sh-list" aria-labelledby={`sh-g-${id}`}>{children}</ul>
    </div>
  );
}

/** The rare items of a group behind one row; open by itself while one of them is the current page. */
function More({ label, open, children }: { label: string; open: boolean; children: ReactNode }) {
  return (
    <li>
      <details className="sh-moreitems" key={open ? 'on' : 'off'} open={open || undefined}>
        <summary className="sh-link">
          <IconChevronDown size={20} />
          <span className="sh-link__label">{label}</span>
        </summary>
        <ul className="sh-list">{children}</ul>
      </details>
    </li>
  );
}

/** The side panel of the admin panel: administration only, with the way back to the meetings on top. */
export function AdminNav({ lang, platform, here, pending }: { lang: Lang; platform: boolean; here: string; pending?: number }) {
  // The panel scrolls on its own: the lit row of a page opened by a link or a reload can be below its edge.
  // The braces matter: newer browsers return a promise here, and React would take it for the effect's cleanup and fail on the next page.
  useEffect(() => {
    document.querySelector('.sh-panel [aria-current]')?.scrollIntoView?.({ block: 'nearest' });
  }, [here]);
  return (
    <>
      <div className="sh-area">
        <NavLink href="/" label={t(lang, 'shBack')} icon={IconChevronLeft} current={false} testId="back-to-meetings" />
        <p className="sh-area__title">{t(lang, 'shAdmin')}</p>
        <OrgName />
      </div>
      {adminGroups(platform).map((g) => {
        const rows = <Rows lang={lang} rows={g.rows} here={here} pending={pending} />;
        if (!g.title) return <ul key={g.id} className="sh-list">{rows}</ul>;
        return (
          <Group key={g.id} id={g.id} title={t(lang, g.title)}>
            {rows}
            {g.rare ? <More label={t(lang, 'shAdminMore')} open={g.rare.some((r) => r.id === here)}><Rows lang={lang} rows={g.rare} here={here} /></More> : null}
          </Group>
        );
      })}
      <ul className="sh-list sh-list--foot">
        <li>
          <NavLink href="/help" label={t(lang, 'shHelp')} icon={IconHelp} current={false} testId="nav-help" />
        </li>
      </ul>
    </>
  );
}

/** Phones have no side panel: the same pages as one picker above the page. */
export function AdminPicker({ lang, platform, here, pending }: { lang: Lang; platform: boolean; here: string; pending?: number }) {
  const option = (r: Row) => <option key={r.id} value={r.id}>{t(lang, r.label) + (r.id === 'hr:team' && pending ? ` (${pending})` : '')}</option>;
  return (
    <div className="adm-picker" data-testid="admin-picker">
      <Select label={t(lang, 'shAdmin')} value={pageOf(here)} onChange={(e) => navigate(rowsOf(platform).find((r) => r.id === e.target.value)?.href ?? '/')}>
        {adminGroups(platform).map((g) => {
          const rows = [...g.rows, ...(g.rare ?? [])].map(option);
          return g.title ? <optgroup key={g.id} label={t(lang, g.title)}>{rows}</optgroup> : rows;
        })}
      </Select>
    </div>
  );
}

/**
 * Attendance in the main panel: the person's own pages, and for the manager of a department, who has no admin panel, the pages
 * about their people. Administrators find those in the admin panel.
 */
export function OwnGroups({ lang, access, isAdmin, here, pending }: { lang: Lang; access: HrAccess | null; isAdmin: boolean; here: string; pending?: number }) {
  const has = access ? groupsFor(access).flatMap((g) => g.items) : [];
  const mine = has.filter((s) => MINE.includes(s)).map(hr);
  const team = isAdmin || access?.isAdmin ? [] : has.filter((s) => !MINE.includes(s)).map(hr);
  return (
    <>
      {mine.length ? <Group id="mine" title={t(lang, 'hrGroupMine')}><Rows lang={lang} rows={mine} here={here} /></Group> : null}
      {team.length ? <Group id="team" title={t(lang, 'hrGroupTeam')}><Rows lang={lang} rows={team} here={here} pending={pending} /></Group> : null}
    </>
  );
}
