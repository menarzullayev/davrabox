import { Suspense, lazy, useEffect, useState } from 'react';
import { PageHead } from '../pages/PageHead';
import { t, type Key, type Lang } from '../i18n';
import { dateText } from '../profile/display';
import { hrPath, parseAppRoute } from '../routes';
import { useShellSlot } from '../shell/AppShell';
import { navigate, useLocationPath } from '../shell/nav';
import { Alert, Button, LoadingState, Select } from '../ui';
import type { AdminClient } from '../admin/client';
import type { CheckinClient } from './api';
import { CheckInPanel } from './CheckInPanel';
import type { FilesClient } from './filesApi';
import type { HrAccess, HrClient, Notice } from './hrApi';
import { TeamBalancesView } from './BalancesViews';
import { ApprovalsView, ApprovedAbsences, HistoryView, RequestsView, TodayOverview } from './HrViews';
import { RecordsView } from './RecordsView';
import { groupsFor, MINE, HR_ITEM as ITEM, type HrGroup as Group, type HrSection } from './sections';
import { TimesheetView } from './TimesheetView';
import { RosterSetup } from './ShiftSetup';
import { MyRoster, RosterView, SwapApprovals, SwapsView } from './RosterViews';

// Employees, departments and the attendance settings are the administrator's screens: their own chunk, nobody else downloads it.
const HrAdmin = lazy(() => import('../admin/HrAdmin').then((m) => ({ default: m.HrAdmin })));
const OrdersView = lazy(() => import('./OrdersView').then((m) => ({ default: m.OrdersView })));
const PeopleFiles = lazy(() => import('./PeopleFiles').then((m) => ({ default: m.PeopleFiles })));
const SetupGuide = lazy(() => import('./SetupGuide').then((m) => ({ default: m.SetupGuide })));

const NOTICE: Record<Notice['kind'], Key> = { roster_change: 'hrNoticeRoster', swap: 'hrNoticeSwap', swap_request: 'hrNoticeSwapAsked', swap_refused: 'hrNoticeSwapRefused' };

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
          {t(lang, NOTICE[n.kind]).replace('{day}', /^\d{4}-\d{2}-\d{2}$/u.test(n.day) ? dateText(new Date(`${n.day}T12:00:00Z`), lang) : n.day)}
        </Alert>
      ))}
    </>
  );
}

/** Everything that waits for a decision; a decision reloads the lists below it that it changed. */
function TeamPage({ client, lang, isAdmin }: { client: HrClient; lang: Lang; isAdmin: boolean }) {
  const [version, setVersion] = useState(0);
  const changed = () => setVersion((v) => v + 1);
  return (
    <div className="adm-stack board-turns">
      <ApprovalsView client={client} lang={lang} onDecided={changed} />
      <SwapApprovals client={client} lang={lang} />
      {isAdmin && <ApprovedAbsences client={client} lang={lang} version={version} onDone={changed} />}
      <TeamBalancesView client={client} lang={lang} version={version} />
    </div>
  );
}

/** The list of HR sections where there is no shell around the page (tests); inside it the side panel has them (shell/SidePanel.tsx). */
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
export function HrPage({ lang, access, hr, checkin, me, adminClient, filesClient, start }: { lang: Lang; access: HrAccess | null; hr: HrClient; checkin: CheckinClient; me?: string; adminClient?: AdminClient; filesClient?: FilesClient; start?: { section: string; tab: string } }) {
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
          <TodayOverview client={hr} lang={lang} onAddPeople={access?.isAdmin ? () => go('people') : undefined}>
            {access?.isAdmin && (
              <Suspense fallback={null}>
                <SetupGuide lang={lang} client={adminClient} />
              </Suspense>
            )}
          </TodayOverview>
        );
      case 'team':
        return <TeamPage client={hr} lang={lang} isAdmin={access?.isAdmin === true} />;
      case 'records':
        return <RecordsView client={hr} lang={lang} />;
      case 'timesheet':
        return <TimesheetView client={hr} lang={lang} />;
      case 'roster':
        return <RosterView client={hr} lang={lang} isAdmin={access?.isAdmin === true} />;
      case 'orders':
        return (
          <Suspense fallback={<LoadingState label={t(lang, 'hrLoading')} />}>
            <OrdersView client={hr} lang={lang} />
          </Suspense>
        );
      case 'files': {
        // Whose file is open, and its tab: /hr/files/<employee>#details.
        const [person = '', tab = ''] = route.kind === 'hr' ? [route.tab, loc.hash.slice(1)] : local.tab.split('#');
        return (
          <Suspense fallback={<LoadingState label={t(lang, 'hrLoading')} />}>
            <PeopleFiles lang={lang} person={person} tab={tab} onOpen={(id, part, replace) => go('files', part ? `${id}#${part}` : id, replace)} client={filesClient} />
          </Suspense>
        );
      }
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
  const report = shell.report;
  useEffect(() => {
    if (current) report?.(`hr:${current}`);
  }, [report, current]);
  const nav = current ? <HrNav lang={lang} groups={groups} current={current} pick={(s) => go(s)} /> : null;
  return (
    <main id="hm-main" className="home hm-main hr-page" tabIndex={-1} data-testid="attendance-page">
      {access === null ? (
        <LoadingState label={t(lang, 'hrLoading')} />
      ) : !current ? (
        <>
          <PageHead title={t(lang, 'shHr')} />
          <p className="muted">{t(lang, 'hrNoAccess')}</p>
        </>
      ) : (
        <>
          {shell.inShell ? null : nav}
          {/* An administrator's pages have the picker of the admin panel (AppShell); here stay the person's own. */}
          {shell.inShell && access.isAdmin && !MINE.includes(current) ? null : <div className="adm-picker" data-testid="hr-section-picker">
            <Select label={t(lang, 'hrSections')} value={current} onChange={(e) => go(e.target.value as HrSection)}>
              {groups.filter((g) => !shell.inShell || !access.isAdmin || g.items.some((s) => MINE.includes(s))).map((g) => (
                <optgroup key={g.label} label={t(lang, g.label)}>
                  {g.items.map((s) => (
                    <option key={s} value={s}>
                      {t(lang, ITEM[s].label)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </div>}
          {access.isEmployee && <Notices client={hr} lang={lang} />}
          {/* These bring the same head with their own buttons. */}
          {current === 'today' || current === 'orders' || current === 'files' || current === 'people' || current === 'departments' || current === 'settings' ? null : <PageHead title={t(lang, ITEM[current].label)} />}
          <div key={current}>{panel(current)}</div>
        </>
      )}
    </main>
  );
}
