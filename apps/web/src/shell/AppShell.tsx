import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { t, type Key, type Lang } from '../i18n';
import {
  Avatar,
  Button,
  IconChat,
  Dialog,
  IconBook,
  IconCamera,
  IconClock,
  IconChevronLeft,
  IconHelp,
  IconHome,
  IconLayoutGrid,
  IconLogout,
  IconMore,
  IconPlus,
  IconSettings,
  IconShieldCheck,
  IconUser,
  IconCalendar,
  LanguageMenu,
  Logo,
  type IconComponent,
  type ThemeChoice,
} from '../ui';
import { AppearanceControls } from '../home/AppearanceControls';
import { OrgSwitcherSlot } from './OrgSwitcher';
import { openAssistant } from '../help/AssistantLauncher';
import { onLinkClick, pathFor, type AppSection } from './nav';
import { ButtonLink } from '../ui/ButtonLink';
import { PLATFORM_PATH, PlatformOwner } from './platform-owner';

/** Where the admin console puts its section list: inside the left panel, under "Admin" (owner decision 1). */
export const ShellSlot = createContext<{ inShell: boolean; adminNav: HTMLElement | null }>({ inShell: false, adminNav: null });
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
  /** The person has the HR (attendance) tab: an attendance employee, a department manager or an administrator. */
  hr?: boolean;
  who: string;
  whoId?: string;
  /** The person's picture (profile), else initials. */
  whoAvatar?: string;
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
  { id: 'settings', label: 'shSettings', icon: IconSettings, testId: 'nav-settings' },
];

const ATTENDANCE: Item = { id: 'attendance', label: 'shAttendance', icon: IconClock, testId: 'nav-attendance' };

// The phone tab bar: these sections of MAIN (same words), with "New meeting" between the second and third; the rest sit in More.
const TABBAR: AppSection[] = ['home', 'meetings', 'settings'];

/** The browser tab's title for a section: "<section> - SamMeet", the word the side panel uses for it. */
export function sectionTitle(lang: Lang, current: AppSection | 'admin' | 'platform'): string {
  const label: Key =
    current === 'platform' ? 'saNav' : current === 'admin' ? 'shAdmin' : current === 'whiteboards' ? 'shLibrary' : current === 'profile' || current === 'devices' || current === 'appearance' ? 'shSettings' : (current === 'attendance' ? 'shAttendance' : (MAIN.find((m) => m.id === current)?.label ?? 'shHome'));
  return `${t(lang, label)} - SamMeet`;
}

function NavLink({ href, label, icon: Icon, current, testId, onClick }: { href: string; label: string; icon: IconComponent; current: boolean; testId: string; onClick?: () => void }) {
  return (
    <a
      className="sh-link"
      href={href}
      aria-current={current ? 'page' : undefined}
      data-testid={testId}
      title={label}
      onClick={(e) => {
        onClick?.();
        if (href.startsWith('/app')) onLinkClick(e, href);
      }}
    >
      <Icon size={20} />
      <span className="sh-link__label">{label}</span>
    </a>
  );
}

/**
 * The signed-in frame: header, compact left panel (desktop; an icon rail on mid widths) and the bottom tab bar on phones.
 * Every style dresses the same markup; the liquid-glass style turns the tab bar into its floating glass bar (lg-home.css).
 */
export function AppShell(props: AppShellProps) {
  const { lang, current } = props;
  const platform = useContext(PlatformOwner);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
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
  const isCurrent = (id: AppSection) => current === id || (id === 'settings' && (current === 'devices' || current === 'profile' || current === 'appearance')) || (id === 'recordings' && current === 'whiteboards');

  return (
    <ShellSlot.Provider value={{ inShell: true, adminNav: slot }}>
      <div className="hm-page sh" data-section={current}>
        <a className="hm-skip" href="#hm-main">
          {t(lang, 'hSkip')}
        </a>
        <header className="hm-header">
          <div className="hm-header__in">
            <a className="sh-brand" href="/app" onClick={(e) => onLinkClick(e, '/app')} aria-label={t(lang, 'shHome')}>
              <Logo height={30} title={t(lang, 'appName')} />
            </a>
            <span className="hm-spacer" />
            {props.who ? (
              <span className="hm-who" title={props.who}>
                <Avatar name={props.who} id={props.whoId} size={32} src={props.whoAvatar} decorative />
                <span className="hm-who__name">{props.who}</span>
              </span>
            ) : null}
            <OrgSwitcherSlot lang={lang} />
            <LanguageMenu lang={lang} onLang={props.onLang} />
            <AppearanceControls lang={lang} onLang={props.onLang} theme={props.theme} onTheme={props.onTheme} relay={props.relay} />
            <Button variant="ghost" size="sm" icon={<IconLogout size={18} />} className="hm-signout" onClick={props.onSignOut} data-testid="signout">
              <span className="hm-signout__label">{t(lang, 'signOut')}</span>
            </Button>
          </div>
        </header>
        <div className="sh-body">
          <aside className="sh-panel" data-admin={current === 'admin' ? '' : undefined}>
            {current === 'admin' ? (
              // The console needs the whole panel for its sections: one way back home, then its own list under a title.
              <nav className="sh-nav" aria-label={t(lang, 'shNav')}>
                <a className="sh-link sh-back" href="/app" data-testid="admin-back" onClick={(e) => onLinkClick(e, '/app')}>
                  <IconChevronLeft size={18} />
                  <span className="sh-link__label">{t(lang, 'shHome')}</span>
                </a>
                <p className="sh-panel__title">
                  <IconShieldCheck size={16} />
                  {t(lang, 'shAdmin')}
                </p>
              </nav>
            ) : (
            <nav className="sh-nav" aria-label={t(lang, 'shNav')}>
              {/* The one action every page needs, always in the same place (the rail shows its icon only). Home and Meetings */}
              {/* carry their own "New meeting" in the page: a second identical button beside it only competed with it. */}
              {current === 'home' || current === 'meetings' ? null : (
                <Button variant="primary" className="sh-new" icon={<IconPlus size={18} />} onClick={props.onNew} data-testid="nav-new" title={t(lang, 'newMeeting')}>
                  <span className="sh-link__label">{t(lang, 'newMeeting')}</span>
                </Button>
              )}
              <ul className="sh-list">
                {(props.hr ? [...MAIN.slice(0, 3), ATTENDANCE, ...MAIN.slice(3)] : MAIN).map((it) => (
                  <li key={it.id}>
                    <NavLink href={pathFor(it.id)} label={t(lang, it.label)} icon={it.icon} current={isCurrent(it.id)} testId={it.testId} />
                  </li>
                ))}
              </ul>
              {/* Help and the admin console are not daily work: their own group under a divider. */}
              <ul className="sh-list sh-list--foot">
                {props.isAdmin ? (
                  <li className="sh-admin">
                    <a
                      className="sh-link"
                      href="/app/admin"
                      data-testid="admin-link"
                      title={t(lang, 'shAdmin')}
                      onClick={(e) => onLinkClick(e, '/app/admin')}
                    >
                      <IconShieldCheck size={20} />
                      <span className="sh-link__label">{t(lang, 'shAdmin')}</span>
                    </a>
                  </li>
                ) : null}
                {platform ? (
                  <li>
                    <NavLink href={PLATFORM_PATH} label={t(lang, 'saNav')} icon={IconLayoutGrid} current={current === 'platform'} testId="platform-link" />
                  </li>
                ) : null}
                <li>
                  <NavLink href="/help" label={t(lang, 'shHelp')} icon={IconHelp} current={false} testId="nav-help" />
                </li>
              </ul>
            </nav>
            )}
            {/* The admin console renders its own section list here (a portal), so there is exactly one of it. */}
            {current === 'admin' ? <div className="sh-admin-slot" ref={setSlot} /> : null}
          </aside>
          <div className="sh-content">{props.children}</div>
        </div>

        {/* Phones: the bottom tab bar (every style; liquid-glass makes it its floating glass bar). */}
        {/* Built from the same list and words as the side panel; the tabs are real links (open in a new tab, Back works). */}
        <nav className="hm-tabbar" aria-label={t(lang, 'hTabs')}>
          {TABBAR.map((id, i) => {
            const it = MAIN.find((m) => m.id === id)!;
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
                {t(lang, it.label)}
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
        <Dialog open={more} onClose={() => setMore(false)} closeLabel={t(lang, 'uiClose')} title={t(lang, 'shMoreTitle')}>
          <ul className="sh-more" data-testid="more-sheet">
            <li>
              <NavLink href={pathFor('recordings')} label={t(lang, 'shLibrary')} icon={IconBook} current={current === 'recordings' || current === 'whiteboards'} testId="more-library" onClick={() => setMore(false)} />
            </li>
            {props.hr ? (
              <li>
                <NavLink href={pathFor('attendance')} label={t(lang, 'shAttendance')} icon={IconClock} current={current === 'attendance'} testId="more-attendance" onClick={() => setMore(false)} />
              </li>
            ) : null}
            <li>
              <NavLink href={pathFor('profile')} label={t(lang, 'shProfile')} icon={IconUser} current={current === 'profile'} testId="more-profile" onClick={() => setMore(false)} />
            </li>
            <li>
              <NavLink href={pathFor('devices')} label={t(lang, 'shDevices')} icon={IconCamera} current={current === 'devices'} testId="more-devices" onClick={() => setMore(false)} />
            </li>
            {props.isAdmin ? (
              <li>
                <NavLink href="/app/admin" label={t(lang, 'shAdmin')} icon={IconShieldCheck} current={current === 'admin'} testId="more-admin" onClick={() => setMore(false)} />
              </li>
            ) : null}
            {platform ? (
              <li>
                <NavLink href={PLATFORM_PATH} label={t(lang, 'saNav')} icon={IconLayoutGrid} current={current === 'platform'} testId="more-platform" onClick={() => setMore(false)} />
              </li>
            ) : null}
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
