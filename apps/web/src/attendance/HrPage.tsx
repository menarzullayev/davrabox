import { Suspense, lazy, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { t, type Key, type Lang } from '../i18n';
import { dateText } from '../profile/display';
import { hrPath, parseAppRoute } from '../routes';
import { useShellSlot } from '../shell/AppShell';
import { navigate, useLocationPath } from '../shell/nav';
import { Alert, Button, IconActivity, IconCalendar, IconCamera, IconCheckCircle, IconClock, IconLayoutGrid, IconLayoutRing, IconRefresh, IconSend, IconSettings, IconUsers, LoadingState, Select, type IconComponent } from '../ui';
import type { AdminClient } from '../admin/client';
import type { CheckinClient } from './api';
import { CheckInPanel } from './CheckInPanel';
import type { HrAccess, HrClient, Notice } from './hrApi';
import { TeamBalancesView } from './BalancesViews';
import { ApprovalsView, HistoryView, RequestsView, TodayOverview } from './HrViews';
import { RecordsView } from './RecordsView';
import { TimesheetView } from './TimesheetView';
import { RosterSetup } from './ShiftSetup';
import { MyRoster, RosterView, SwapApprovals, SwapsView } from './RosterViews';

// Employees, departments and the attendance settings are the administrator's screens: their own chunk, nobody else downloads it.
const HrAdmin = lazy(() => import('../admin/HrAdmin').then((m) => ({ default: m.HrAdmin })));
const SetupGuide = lazy(() => import('./SetupGuide').then((m) => ({ default: m.SetupGuide })));

export type HrSection = 'checkin' | 'history' | 'requests' | 'schedule' | 'today' | 'team' | 'records' | 'timesheet' | 'roster' | 'people' | 'departments' | 'settings' | 'shifts';
const ITEM: Record<HrSection, { label: Key; icon: IconComponent }> = {
  checkin: { label: 'hrTabCheckin', icon: IconCamera },
  history: { label: 'hrTabHistory', icon: IconClock },
  requests: { label: 'hrTabRequests', icon: IconSend },
  schedule: { label: 'roTabSchedule', icon: IconCalendar },
  today: { label: 'hrTabDashboard', icon: IconActivity },
  team: { label: 'hrTabTeam', icon: IconCheckCircle },
  records: { label: 'hrTabRecords', icon: IconClock },
  timesheet: { label: 'hrTabTimesheet', icon: IconLayoutGrid },
  roster: { label: 'roTabRoster', icon: IconCalendar },
  people: { label: 'admUsers', icon: IconUsers },
  departments: { label: 'admDepartments', icon: IconLayoutRing },
  settings: { label: 'hrTabSettings', icon: IconSettings },
  shifts: { label: 'roTabSetup', icon: IconRefresh },
};
interface Group {
  label: Key;
  items: HrSection[];
}

/**
 * The side panel a person gets in HR: employees check in and see their own days and requests; managers see today, decide on
 * requests and plan shifts; administrators also have the timesheet, the employees and the settings.
 */
export function groupsFor(a: HrAccess): Group[] {
  const lead = a.isManager || a.isAdmin;
  const groups: Group[] = [
    { label: 'hrGroupMine', items: a.isEmployee ? ['checkin', 'history', 'requests', 'schedule'] : [] },
    { label: 'hrGroupTeam', items: [...(lead ? (['today', 'team', 'records'] as const) : []), ...(a.isAdmin ? (['timesheet'] as const) : []), ...(lead ? (['roster'] as const) : [])] },
    { label: 'hrGroupStaff', items: a.isAdmin ? ['people', 'departments'] : [] },
    { label: 'hrGroupSetup', items: a.isAdmin ? ['settings', 'shifts'] : [] },
  ];
  return groups.filter((g) => g.items.length > 0);
}

/** Roster and swap notices: shown until the person dismisses them. */
function Notices({ client, lang }: { client: HrClient; lang: Lang }) {
  const [items, setItems] = useState<Notice[]>([]);
  useEffect(() => {
    client.notices().then((r) => setItems(r.items), () => undefined);
  }, [client]);
  return (
    <>
      {items.map((n) => (
        <Alert
          key={n.id}
          tone="warning"
          dismissLabel={t(lang, 'hrDismiss')}
          onDismiss={() => {
            setItems((x) => x.filter((i) => i.id !== n.id));
            void client.readNotice(n.id).catch(() => undefined);
          }}
        >
          {t(lang, n.kind === 'swap' ? 'hrNoticeSwap' : 'hrNoticeRoster').replace('{day}', /^\d{4}-\d{2}-\d{2}$/u.test(n.day) ? dateText(new Date(`${n.day}T12:00:00Z`), lang) : n.day)}
        </Alert>
      ))}
    </>
  );
}

/** The list of HR sections: in the shell's side panel (wide screens), else above the content. */
function HrNav({ lang, groups, current, pick }: { lang: Lang; groups: Group[]; current: HrSection; pick: (s: HrSection) => void }) {
  return (
    <nav aria-label={t(lang, 'hrSections')} className="adm-nav">
      {groups.map((g) => (
        <div className="adm-nav__group" key={g.label}>
          <p className="adm-nav__title" id={`hr-g-${g.label}`}>
            {t(lang, g.label)}
          </p>
          <ul aria-labelledby={`hr-g-${g.label}`}>
            {g.items.map((id) => {
              const { icon: Icon, label } = ITEM[id];
              return (
                <li key={id}>
                  <Button type="button" variant="ghost" aria-current={current === id ? 'page' : undefined} data-active={current === id ? '' : undefined} data-testid={`hr-nav-${id}`} onClick={() => pick(id)}>
                    <Icon size={18} />
                    <span>{t(lang, label)}</span>
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/**
 * HR: /hr and /hr/<section>, a part of the site with its own side panel (owner decision 2026-12-23): attendance, the timesheet
 * and the employees. `access` comes from the API (the database's role), never from the token.
 */
export function HrPage({ lang, access, hr, checkin, me, adminClient, start }: { lang: Lang; access: HrAccess | null; hr: HrClient; checkin: CheckinClient; me?: string; adminClient?: AdminClient; start?: { section: string; tab: string } }) {
  const shell = useShellSlot();
  const loc = useLocationPath();
  const groups = access ? groupsFor(access) : [];
  const all = groups.flatMap((g) => g.items);
  // The address names the section; outside the app's own address (labs, tests) the choice is kept here.
  const route = parseAppRoute(loc.path);
  const [local, setLocal] = useState(start ?? { section: '', tab: '' });
  const wanted = route.kind === 'hr' ? route : local;
  const current = all.find((s) => s === wanted.section) ?? all[0];
  // An address this person has no right to (or an old one) becomes the address of what is shown.
  const stray = route.kind === 'hr' && route.section !== '' && current !== undefined && current !== route.section;
  useEffect(() => {
    if (stray && current) navigate(hrPath(current), { replace: true });
  }, [stray, current]);
  const go = (section: HrSection, tab = '', replace = false) => {
    if (route.kind === 'hr') navigate(hrPath(section, tab), { replace });
    else setLocal({ section, tab });
  };
  const panel = (id: HrSection) => {
    switch (id) {
      case 'checkin':
        return <CheckInPanel client={checkin} lang={lang} />;
      case 'history':
        return <HistoryView client={hr} lang={lang} />;
      case 'requests':
        return <RequestsView client={hr} lang={lang} />;
      case 'schedule':
        return (
          <div className="adm-stack">
            <MyRoster client={hr} lang={lang} />
            <SwapsView client={hr} lang={lang} />
          </div>
        );
      case 'today':
        return (
          <div className="adm-stack">
            {access?.isAdmin && (
              <Suspense fallback={null}>
                <SetupGuide lang={lang} client={adminClient} />
              </Suspense>
            )}
            <TodayOverview client={hr} lang={lang} onAddPeople={access?.isAdmin ? () => go('people') : undefined} />
          </div>
        );
      case 'team':
        return (
          <div className="adm-stack">
            <ApprovalsView client={hr} lang={lang} />
            <SwapApprovals client={hr} lang={lang} />
            <TeamBalancesView client={hr} lang={lang} />
          </div>
        );
      case 'records':
        return <RecordsView client={hr} lang={lang} />;
      case 'timesheet':
        return <TimesheetView client={hr} lang={lang} />;
      case 'roster':
        return <RosterView client={hr} lang={lang} isAdmin={access?.isAdmin === true} />;
      case 'shifts':
        return <RosterSetup client={hr} lang={lang} />;
      default:
        return (
          <Suspense fallback={<LoadingState label={t(lang, 'hrLoading')} />}>
            <HrAdmin lang={lang} section={id} tab={wanted.tab} onTab={(tab) => go('settings', tab, true)} me={me} client={adminClient} />
          </Suspense>
        );
    }
  };
  const nav = current ? <HrNav lang={lang} groups={groups} current={current} pick={(s) => go(s)} /> : null;
  return (
    <main id="hm-main" className="home hm-main hr-page" tabIndex={-1} data-testid="attendance-page">
      {access === null ? (
        <LoadingState label={t(lang, 'hrLoading')} />
      ) : !current ? (
        <>
          <h1 className="sec-title">{t(lang, 'shHr')}</h1>
          <p className="muted">{t(lang, 'hrNoAccess')}</p>
        </>
      ) : (
        <>
          {shell.inShell ? (shell.adminNav ? createPortal(nav, shell.adminNav) : null) : nav}
          <div className="adm-picker" data-testid="hr-section-picker">
            <Select label={t(lang, 'hrSections')} value={current} onChange={(e) => go(e.target.value as HrSection)}>
              {groups.map((g) => (
                <optgroup key={g.label} label={t(lang, g.label)}>
                  {g.items.map((s) => (
                    <option key={s} value={s}>
                      {t(lang, ITEM[s].label)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </div>
          {/* The administrator's screens bring their own heading and buttons. */}
          <h1 className={current === 'people' || current === 'settings' ? 'dx-sr-only' : 'sec-title hr-page__title'}>{t(lang, ITEM[current].label)}</h1>
          {access.isEmployee && <Notices client={hr} lang={lang} />}
          <div key={current}>{panel(current)}</div>
        </>
      )}
    </main>
  );
}
