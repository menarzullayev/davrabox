import { QueryClientContext } from '@tanstack/react-query';
import { createContext, lazy, Suspense, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { t, type Key, type Lang } from '../i18n';
import {
  Avatar,
  Button,
  IconButton,
  IconChat,
  Dialog,
  IconBook,
  IconCamera,
  IconChevronDown,
  IconClock,
  IconHelp,
  IconHome,
  IconLogout,
  IconMore,
  IconPlus,
  IconSettings,
  IconShieldCheck,
  IconUser,
  IconCalendar,
  LanguageMenu,
  Logo,
  Menu,
  type IconComponent,
  type ThemeChoice,
} from '../ui';
import { ContactDialog } from '../brand/ContactDialog';
import { AppearanceControls } from '../home/AppearanceControls';
import { OrgBar, OrgGate } from './OrgBar';
import { OrgSwitcherSlot } from './OrgSwitcher';
import { openAssistant } from '../help/AssistantLauncher';
import { MINE } from '../attendance/sections';
import type { HrAccess } from '../attendance/hrApi';
import { NavLink } from './NavLink';
import { parseAppRoute } from '../routes';
import { adminHome, AdminNav, AdminPicker, OwnGroups } from './SidePanel';
import { navigate, onLinkClick, pathFor, useLocationPath, type AppSection } from './nav';
import { ButtonLink } from '../ui/ButtonLink';
import { PanelGuess, PlatformOwner } from './platform-owner';

const MyInvitations = lazy(() => import('./MyInvitations'));

/** Inside the shell, HR and the admin console tell the side panel which of their sections is shown ("hr:today", "admin:audit"). */
export const ShellSlot = createContext<{ inShell: boolean; report?: (here: string) => void }>({ inShell: false });
export const useShellSlot = () => useContext(ShellSlot);

export interface AppShellProps {
  lang: Lang;
  onLang: (l: Lang) => void;
  theme: ThemeChoice;
  onTheme: (v: ThemeChoice) => void;
  relay?: { value: boolean; onChange: (v: boolean) => void };
  /** The current section; 'admin' while the admin console is open. */
  current: AppSection | 'admin' | 'platform';
  isAdmin: boolean;
  /** What the person may do in HR (null or absent = nothing: no attendance groups in the panel). */
  access?: HrAccess | null;
  /** Requests waiting for this person's decision: a number beside "Approvals". */
  pending?: number;
  who: string;
  whoId?: string;
  /** The person's picture (profile), else initials. */
  whoAvatar?: string;
  /** Shown under the name in the account menu. */
  whoEmail?: string;
  onSignOut: () => void;
  /** "New meeting" of the phone tab bar. */
  onNew: () => void;
  /** The page has the help assistant: on phones it opens from the "More" sheet instead of a floating button (LT-7). */
  assistant?: boolean;
  children: ReactNode;
}

interface Item {
  id: AppSection;
  label: Key;
  icon: IconComponent;
  testId: string;
}

// Only real sections (decision 1): Home, Meetings, Recordings, Whiteboards, Settings; Admin for admins; Help.
const MAIN: Item[] = [
  { id: 'home', label: 'shHome', icon: IconHome, testId: 'nav-home' },
  { id: 'meetings', label: 'shMeetings', icon: IconCalendar, testId: 'nav-meetings' },
  // Recordings and whiteboards are one Library (owner request); its tabs switch between the two addresses.
  { id: 'recordings', label: 'shLibrary', icon: IconBook, testId: 'nav-library' },
];
const SETTINGS: Item = { id: 'settings', label: 'shSettings', icon: IconSettings, testId: 'nav-settings' };
const HR: Item = { id: 'attendance', label: 'hrGroupTeam', icon: IconClock, testId: 'nav-attendance' };

// The phone tab bar: home, meetings, "New meeting", then attendance for those who have it (else Settings); the rest sit in More.

/** The browser tab's title for a section: "<section> - SamMeet", the word the side panel uses for it. */
export function sectionTitle(lang: Lang, current: AppSection | 'admin' | 'platform'): string {
  const label: Key =
    current === 'platform' || current === 'admin' ? 'shAdmin' : current === 'whiteboards' ? 'shLibrary' : current === 'profile' || current === 'devices' || current === 'appearance' ? 'shSettings' : (current === 'attendance' ? 'shHr' : (current === 'settings' ? 'shSettings' : (MAIN.find((m) => m.id === current)?.label ?? 'shHome')));
  return `${t(lang, label)} - SamMeet`;
}

/**
 * The signed-in frame: header, compact left panel (desktop; an icon rail on mid widths) and the bottom tab bar on phones.
 * Every style dresses the same markup; the liquid-glass style turns the tab bar into its floating glass bar (lg-home.css).
 */
export function AppShell(props: AppShellProps) {
  const { lang, current } = props;
  const guess = useContext(PanelGuess);
  const data = useContext(QueryClientContext); // absent in tests and labs without the app's data layer
  const platform = useContext(PlatformOwner) || guess?.platform === true;
  const isAdmin = props.isAdmin || guess?.isAdmin === true;
  const [here, setHere] = useState('');
  const slot = useMemo(() => ({ inShell: true, report: setHere }), []);
  const [more, setMore] = useState(false);
  // Settings has four tabs (Profile, Meeting, Devices, Appearance) and the Library two: the one panel item stays lit for each.
  // A new section is a new page for assistive technology: its title in the browser tab, and focus moves to its content
  // (not on the first render: the page has just loaded and the browser already starts at the top).
  const first = useRef(true);
  useEffect(() => {
    document.title = sectionTitle(lang, current);
  }, [lang, current]);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    document.getElementById('hm-main')?.focus({ preventScroll: true });
  }, [current]);
  const route = parseAppRoute(useLocationPath().path);
  const access = props.access ?? guess?.access ?? null;
  const hr = access !== null && (access.isEmployee || access.isManager || access.isAdmin);
  const grouped = hr || isAdmin || platform;
  const adminPage = adminHome(isAdmin, platform);
  // The admin panel is a place of its own (owner request 2026-12-25): its pages have a side panel with administration only. The
  // employee's own attendance pages stay beside the meetings, an administrator's too.
  const hrPage = (route.kind === 'hr' && route.section) || here.slice('hr:'.length) || (access?.isEmployee ? 'checkin' : '');
  const inAdmin = adminPage !== null && (current === 'admin' || current === 'platform' || (current === 'attendance' && !(MINE as readonly string[]).includes(hrPage)));
  // Pages about one organisation; the stored conversations of the assistant belong to the platform.
  const orgPage = (current === 'admin' && !(route.kind === 'admin' && route.section === 'assistant')) || current === 'attendance';
  const tabs = [MAIN[0]!, MAIN[1]!, hr ? HR : SETTINGS];
  const isCurrent = (id: AppSection) => current === id || (id === 'settings' && (current === 'devices' || current === 'profile' || current === 'appearance')) || (id === 'recordings' && current === 'whiteboards');

  const who = (
    <span className="hm-who">
      <Avatar name={props.who || '?'} id={props.whoId} size={40} src={props.whoAvatar} decorative />
      <span className="hm-who__text">
        <strong>{props.who}</strong>
        {props.whoEmail && props.whoEmail !== props.who ? <span>{props.whoEmail}</span> : null}
      </span>
    </span>
  );
  return (
    <ShellSlot.Provider value={slot}>
      <div className="hm-page sh" data-section={current} data-console={grouped ? '' : undefined}>
        <a className="hm-skip" href="#hm-main">
          {t(lang, 'hSkip')}
        </a>
        <header className="hm-header">
          <div className="hm-header__in">
            <a className="sh-brand" href="/" onClick={(e) => onLinkClick(e, '/')} aria-label={t(lang, 'shHome')}>
              <Logo height={30} title={t(lang, 'appName')} />
            </a>
            <span className="hm-spacer" />
            {/* The platform administrator chooses the organisation inside HR and administration (OrgBar), not twice. */}
            {platform && (inAdmin || orgPage) ? null : <OrgSwitcherSlot lang={lang} />}
            <LanguageMenu lang={lang} onLang={props.onLang} />
            <AppearanceControls lang={lang} onLang={props.onLang} theme={props.theme} onTheme={props.onTheme} relay={props.relay} />
            {/* The assistant sits in the bar: floating over the page it covered the last column's buttons (phones: in "More"). */}
            {props.assistant ? <IconButton className="sh-ask" variant="ghost" label={t(lang, 'asOpen')} icon={<IconChat size={20} />} onClick={openAssistant} data-testid="header-assistant" /> : null}
            {/* The account: who is signed in, and everything that is about them, in one menu at the end of the row. */}
            <Menu
              align="end"
              header={who}
              items={[
                ...(adminPage ? [{ id: 'admin', label: t(lang, 'shAdmin'), icon: <IconShieldCheck size={16} />, testId: 'account-admin', onSelect: () => navigate(adminPage) }] : []),
                { id: 'profile', label: t(lang, 'shProfile'), icon: <IconUser size={16} />, testId: 'account-profile', onSelect: () => navigate(pathFor('profile')) },
                { id: 'settings', label: t(lang, 'shSettings'), icon: <IconSettings size={16} />, testId: 'account-settings', onSelect: () => navigate(pathFor('settings')) },
                { id: 'signout', label: t(lang, 'signOut'), icon: <IconLogout size={16} />, separatorBefore: true, testId: 'signout', onSelect: props.onSignOut },
              ]}
              trigger={(p) => (
                <Button {...p} variant="ghost" className="hm-account" data-testid="account-menu" aria-label={props.who ? `${t(lang, 'shAccount')}: ${props.who}` : t(lang, 'shAccount')} title={props.who || undefined}>
                  <Avatar name={props.who || '?'} id={props.whoId} size={32} src={props.whoAvatar} decorative />
                  <span className="hm-account__name">{props.who}</span>
                  <IconChevronDown size={16} />
                </Button>
              )}
            />
          </div>
        </header>
        <div className="sh-body">
          <aside className="sh-panel">
            <nav className="sh-nav" aria-label={t(lang, 'shNav')}>
              {inAdmin ? <AdminNav lang={lang} platform={platform} here={here} pending={props.pending} /> : (
              <>
              <ul className="sh-list">
                {MAIN.map((it) => (
                  <li key={it.id}>
                    <NavLink href={pathFor(it.id)} label={t(lang, it.label)} icon={it.icon} current={isCurrent(it.id)} testId={it.testId} />
                  </li>
                ))}
                {adminPage ? (
                  <li>
                    <NavLink href={adminPage} label={t(lang, 'shAdmin')} icon={IconShieldCheck} current={false} testId={platform ? 'platform-link' : 'admin-link'} />
                  </li>
                ) : null}
              </ul>
              <OwnGroups lang={lang} access={access} isAdmin={adminPage !== null} here={current === 'attendance' ? here : ''} pending={props.pending} />
              <ul className="sh-list sh-list--foot">
                <li>
                  <NavLink href={pathFor('settings')} label={t(lang, 'shSettings')} icon={IconSettings} current={isCurrent('settings')} testId="nav-settings" />
                </li>
                <li>
                  <NavLink href="/help" label={t(lang, 'shHelp')} icon={IconHelp} current={false} testId="nav-help" />
                </li>
              </ul>
              {/* Home and Meetings carry their own "New meeting"; the longer panel of an organisation leaves it to them. */}
              {grouped || current === 'home' || current === 'meetings' ? null : (
                <Button variant="primary" className="sh-new" icon={<IconPlus size={18} />} onClick={props.onNew} data-testid="nav-new" title={t(lang, 'newMeeting')}>
                  <span className="sh-link__label">{t(lang, 'newMeeting')}</span>
                </Button>
              )}
              </>
              )}
            </nav>
          </aside>
          <div className="sh-content">
            {inAdmin ? <AdminPicker lang={lang} platform={platform} here={here} /> : null}
            {orgPage ? <OrgBar lang={lang} /> : null}
            {current === 'home' && data ? <Suspense fallback={null}><MyInvitations lang={lang} /></Suspense> : null}
            {orgPage ? <OrgGate lang={lang}>{props.children}</OrgGate> : props.children}
          </div>
        </div>

        {/* Phones: the bottom tab bar (every style; liquid-glass makes it its floating glass bar). */}
        {/* Built from the same list and words as the side panel; the tabs are real links (open in a new tab, Back works). */}
        <nav className="hm-tabbar" aria-label={t(lang, 'hTabs')}>
          {tabs.map((it, i) => {
            const id = it.id;
            const link = (
              <ButtonLink
                key={id}
                variant="ghost"
                className="hm-tabbar__item"
                href={pathFor(id)}
                aria-current={isCurrent(id) ? 'page' : undefined}
                data-testid={`tab-${id}`}
                onClick={(e) => onLinkClick(e, pathFor(id))}
              >
                <it.icon />
                {t(lang, id === 'attendance' ? 'hTabAttendance' : it.label)}
              </ButtonLink>
            );
            // "New meeting" sits in the middle of the bar: short word on screen, the full name for screen readers.
            return i === 2 ? [
              <Button key="new" variant="ghost" className="hm-tabbar__item hm-tabbar__new" icon={<IconPlus />} data-testid="tab-new" aria-label={t(lang, 'newMeeting')} onClick={props.onNew}>
                {t(lang, 'hTabNew')}
              </Button>,
              link,
            ] : link;
          })}
          <Button variant="ghost" className="hm-tabbar__item" icon={<IconMore />} data-testid="tab-more" aria-haspopup="dialog" aria-expanded={more} onClick={() => setMore(true)}>
            {t(lang, 'shMore')}
          </Button>
        </nav>
        <ContactDialog lang={lang} />
        <Dialog open={more} onClose={() => setMore(false)} closeLabel={t(lang, 'uiClose')} title={t(lang, 'shMoreTitle')}>
          <div className="sh-more__who">{who}</div>
          <ul className="sh-more" data-testid="more-sheet">
            {adminPage ? (
              <li>
                <NavLink href={adminPage} label={t(lang, 'shAdmin')} icon={IconShieldCheck} current={current === 'admin' || current === 'platform'} testId="more-admin" onClick={() => setMore(false)} />
              </li>
            ) : null}
            <li>
              <NavLink href={pathFor('recordings')} label={t(lang, 'shLibrary')} icon={IconBook} current={current === 'recordings' || current === 'whiteboards'} testId="more-library" onClick={() => setMore(false)} />
            </li>
            {hr ? (
              <li>
                <NavLink href={pathFor('settings')} label={t(lang, 'shSettings')} icon={IconSettings} current={current === 'settings'} testId="more-settings" onClick={() => setMore(false)} />
              </li>
            ) : null}
            <li>
              <NavLink href={pathFor('profile')} label={t(lang, 'shProfile')} icon={IconUser} current={current === 'profile'} testId="more-profile" onClick={() => setMore(false)} />
            </li>
            <li>
              <NavLink href={pathFor('devices')} label={t(lang, 'shDevices')} icon={IconCamera} current={current === 'devices'} testId="more-devices" onClick={() => setMore(false)} />
            </li>
            <li>
              <NavLink href="/help" label={t(lang, 'shHelp')} icon={IconHelp} current={false} testId="more-help" onClick={() => setMore(false)} />
            </li>
            {props.assistant ? (
              <li>
                <Button
                  variant="ghost"
                  className="sh-link sh-more__btn"
                  icon={<IconChat size={20} />}
                  data-testid="more-assistant"
                  onClick={() => {
                    setMore(false);
                    openAssistant();
                  }}
                >
                  <span className="sh-link__label">{t(lang, 'asOpen')}</span>
                </Button>
              </li>
            ) : null}
          </ul>
        </Dialog>
      </div>
    </ShellSlot.Provider>
  );
}
