import type { ReactNode } from 'react';
import { groupsFor, HR_ITEM, type HrSection } from '../attendance/sections';
import type { HrAccess } from '../attendance/hrApi';
import { t, type Key, type Lang } from '../i18n';
import { adminPath, hrPath } from '../routes';
import { Badge, IconChat, IconChevronDown, IconLayoutGrid, IconLink, IconLock, IconMail, IconSettings, IconShieldCheck, IconUsers, type IconComponent } from '../ui';
import { NavLink } from './NavLink';
import { OrgName } from './OrgBar';
import { PLATFORM_PATH } from './platform-owner';

const ADMIN: Array<{ id: string; label: Key; icon: IconComponent }> = [
  { id: 'audit', label: 'admAudit', icon: IconShieldCheck },
  { id: 'integrations', label: 'admIntegrations', icon: IconLink },
  { id: 'encryption', label: 'admEncryption', icon: IconLock },
];

/** Parts of the platform administrator's panel with a row of their own; its first page is "Admin panel" itself. */
const PLATFORM: Array<{ id: string; label: Key; icon: IconComponent }> = [
  { id: 'accounts', label: 'saTabAccounts', icon: IconUsers },
  { id: 'requests', label: 'saTabRequests', icon: IconMail },
];

/**
 * The way into the admin panel, for administrators only (owner request 2026-12-25): the platform administrator's covers every
 * organisation, an organisation administrator's their own. null = this person has none.
 */
export function adminHome(isAdmin: boolean, platform: boolean): string | null {
  return platform ? PLATFORM_PATH : isAdmin ? adminPath() : null;
}

function Group({ id, title, note, children }: { id: string; title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="sh-g">
      <p className="sh-group" id={`sh-g-${id}`}>{title}</p>
      {note}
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

/**
 * The organisation's part of the one side panel (owner's choice from mockups, 2026-12-24): attendance, the organisation and the
 * platform stand under the meetings on every page, so nobody goes "back to home" to change from one to another. Each person gets
 * only what their role allows. `here` is the page shown, as "hr:today" or "admin:audit".
 */
export function OrgGroups({ lang, access, isAdmin, platform, here, pending }: { lang: Lang; access: HrAccess | null; isAdmin: boolean; platform: boolean; here: string; pending?: number }) {
  const has = new Set(access ? groupsFor(access).flatMap((g) => g.items) : []);
  const hr = (ids: HrSection[]) =>
    ids.filter((s) => has.has(s)).map((s) => (
      <li key={s}>
        <NavLink href={hrPath(s)} label={t(lang, HR_ITEM[s].label)} icon={HR_ITEM[s].icon} current={here === `hr:${s}`} testId={`hr-nav-${s}`} badge={s === 'team' && pending ? <Badge tone="warning">{pending}</Badge> : undefined} />
      </li>
    ));
  const mine = hr(['checkin', 'history', 'requests', 'schedule']);
  const team = hr(['today', 'team', 'records', 'timesheet', 'roster']);
  const setup = hr(['settings', 'shifts']);
  const staff = hr(['people', 'departments']);
  const rare = ADMIN.some((a) => here === `admin:${a.id}`);
  return (
    <>
      {mine.length ? <Group id="mine" title={t(lang, 'hrGroupMine')}>{mine}</Group> : null}
      {team.length ? (
        <Group id="team" title={t(lang, 'hrGroupTeam')}>
          {team}
          {setup.length ? <More label={t(lang, 'shSetup')} open={here === 'hr:settings' || here === 'hr:shifts'}>{setup}</More> : null}
        </Group>
      ) : null}
      {staff.length || isAdmin ? (
        <Group id="org" title={t(lang, 'shGroupOrg')} note={<OrgName />}>
          {/* The platform administrator inside an organisation: its own admin panel, beside theirs at the top. */}
          {isAdmin && platform ? (
            <li>
              <NavLink href={adminPath()} label={t(lang, 'admOverview')} icon={IconLayoutGrid} current={here === 'admin:overview'} testId="admin-overview" />
            </li>
          ) : null}
          {staff}
          {isAdmin ? (
            <>
              <li>
                <NavLink href={adminPath('settings')} label={t(lang, 'shOrgSettings')} icon={IconSettings} current={here === 'admin:settings'} testId="admin-settings" />
              </li>
              <More label={t(lang, 'shAdminMore')} open={rare}>
                {ADMIN.map((a) => (
                  <li key={a.id}>
                    <NavLink href={adminPath(a.id)} label={t(lang, a.label)} icon={a.icon} current={here === `admin:${a.id}`} testId={`admin-${a.id}`} />
                  </li>
                ))}
              </More>
            </>
          ) : null}
        </Group>
      ) : null}
      {platform ? (
        <Group id="platform" title={t(lang, 'saNav')}>
          {PLATFORM.map((p) => (
            <li key={p.id}>
              <NavLink href={`${PLATFORM_PATH}#${p.id}`} label={t(lang, p.label)} icon={p.icon} current={here === `platform:${p.id}`} testId={`platform-${p.id}`} />
            </li>
          ))}
          <li>
            <NavLink href={adminPath('assistant')} label={t(lang, 'admAssistant')} icon={IconChat} current={here === 'admin:assistant'} testId="admin-assistant" />
          </li>
        </Group>
      ) : null}
    </>
  );
}
