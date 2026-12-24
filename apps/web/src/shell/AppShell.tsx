import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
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
  IconUsers,
  IconCalendar,
  LanguageMenu,
  Logo,
  Menu,
  type IconComponent,
  type ThemeChoice,
} from '../ui';
import { ContactDialog } from '../brand/ContactDialog';
import { AppearanceControls } from '../home/AppearanceControls';
import { OrgBar, OrgName } from './OrgBar';
import { OrgSwitcherSlot } from './OrgSwitcher';
import { openAssistant } from '../help/AssistantLauncher';
import { navigate, onLinkClick, pathFor, type AppSection } from './nav';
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
  { id: 'settings', label: 'shSettings', icon: IconSettings, testId: 'nav-settings' },
];

// The phone tab bar: these sections of MAIN (same words), with "New meeting" between the second and third; the rest sit in More.
const TABBAR: AppSection[] = ['home', 'meetings', 'settings'];

/** The browser tab's title for a section: "<section> - SamMeet", the word the side panel uses for it. */
export function sectionTitle(lang: Lang, current: AppSection | 'admin' | 'platform'): string {
  const label: Key =
    current === 'platform' ? 'saNav' : current === 'admin' ? 'shAdmin' : current === 'whiteboards' ? 'shLibrary' : current === 'profile' || current === 'devices' || current === 'appearance' ? 'shSettings' : (current === 'attendance' ? 'shHr' : (MAIN.find((m) => m.id === current)?.label ?? 'shHome'));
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
        if (href !== '/help') onLinkClick(e, href);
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
  // The parts with a side panel of their own.
  const ownPanel = current === 'admin' || current === 'attendance';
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
    <ShellSlot.Provider value={{ inShell: true, adminNav: slot }}>
      <div className="hm-page sh" data-section={current} data-console={ownPanel ? '' : undefined}>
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
            {platform && ownPanel ? null : <OrgSwitcherSlot lang={lang} />}
            <LanguageMenu lang={lang} onLang={props.onLang} />
            <AppearanceControls lang={lang} onLang={props.onLang} theme={props.theme} onTheme={props.onTheme} relay={props.relay} />
            {/* The assistant sits in the bar: floating over the page it covered the last column's buttons (phones: in "More"). */}
            {props.assistant ? <IconButton className="sh-ask" variant="ghost" label={t(lang, 'asOpen')} icon={<IconChat size={20} />} onClick={openAssistant} data-testid="header-assistant" /> : null}
            {/* The account: who is signed in, and everything that is about them, in one menu at the end of the row. */}
            <Menu
              align="end"
              header={who}
              items={[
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
          <aside className="sh-panel" data-admin={ownPanel ? '' : undefined}>
            {ownPanel ? (
              // HR and the admin console need the whole panel for their sections: one way back home, then their own list under a title.
              <nav className="sh-nav" aria-label={t(lang, 'shNav')}>
                <a className="sh-link sh-back" href="/" data-testid="admin-back" onClick={(e) => onLinkClick(e, '/')}>
                  <IconChevronLeft size={18} />
                  <span className="sh-link__label">{t(lang, 'shHome')}</span>
                </a>
                <p className="sh-panel__title">
                  {current === 'admin' ? <IconShieldCheck size={16} /> : <IconUsers size={16} />}
                  {t(lang, current === 'admin' ? 'shAdmin' : 'shHr')}
                </p>
                <OrgName />
              </nav>
            ) : (
            <nav className="sh-nav" aria-label={t(lang, 'shNav')}>
              <ul className="sh-list">
                {MAIN.map((it) => (
                  <li key={it.id}>
                    <NavLink href={pathFor(it.id)} label={t(lang, it.label)} icon={it.icon} current={isCurrent(it.id)} testId={it.testId} />
                  </li>
                ))}
              </ul>
              {/* The organisation's own parts, each with a side panel of its own: HR, the admin console, the platform. */}
              {props.hr || props.isAdmin || platform ? (
                <>
                  <p className="sh-group" id="sh-g-org">{t(lang, 'shGroupOrg')}</p>
                  <ul className="sh-list" aria-labelledby="sh-g-org">
                    {props.hr ? (
                      <li>
                        <NavLink href={pathFor('attendance')} label={t(lang, 'shHr')} icon={IconUsers} current={false} testId="nav-attendance" />
                      </li>
                    ) : null}
                    {props.isAdmin ? (
                      <li className="sh-admin">
                        <NavLink href="/admin" label={t(lang, 'shAdmin')} icon={IconShieldCheck} current={false} testId="admin-link" />
                      </li>
                    ) : null}
                    {platform ? (
                      <li>
                        <NavLink href={PLATFORM_PATH} label={t(lang, 'saNav')} icon={IconLayoutGrid} current={current === 'platform'} testId="platform-link" />
                      </li>
                    ) : null}
                  </ul>
                </>
              ) : null}
              <ul className="sh-list sh-list--foot">
                <li>
                  <NavLink href="/help" label={t(lang, 'shHelp')} icon={IconHelp} current={false} testId="nav-help" />
                </li>
              </ul>
              {/* Under the list, so the sections never move from page to page. Home and Meetings carry their own "New meeting" */}
              {/* in the page: a second identical button beside it only competed with it (owner screenshot 2026-12-22). */}
              {current === 'home' || current === 'meetings' ? null : (
                <Button variant="primary" className="sh-new" icon={<IconPlus size={18} />} onClick={props.onNew} data-testid="nav-new" title={t(lang, 'newMeeting')}>
                  <span className="sh-link__label">{t(lang, 'newMeeting')}</span>
                </Button>
              )}
            </nav>
            )}
            {/* HR and the admin console render their own section list here (a portal), so there is exactly one of it. */}
            {ownPanel ? <div className="sh-admin-slot" ref={setSlot} /> : null}
          </aside>
          <div className="sh-content">
            {ownPanel ? <OrgBar lang={lang} /> : null}
            {props.children}
          </div>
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
        <ContactDialog lang={lang} />
        <Dialog open={more} onClose={() => setMore(false)} closeLabel={t(lang, 'uiClose')} title={t(lang, 'shMoreTitle')}>
          <div className="sh-more__who">{who}</div>
          <ul className="sh-more" data-testid="more-sheet">
            <li>
              <NavLink href={pathFor('recordings')} label={t(lang, 'shLibrary')} icon={IconBook} current={current === 'recordings' || current === 'whiteboards'} testId="more-library" onClick={() => setMore(false)} />
            </li>
            {props.hr ? (
              <li>
                <NavLink href={pathFor('attendance')} label={t(lang, 'shHr')} icon={IconUsers} current={current === 'attendance'} testId="more-attendance" onClick={() => setMore(false)} />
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
                <NavLink href="/admin" label={t(lang, 'shAdmin')} icon={IconShieldCheck} current={current === 'admin'} testId="more-admin" onClick={() => setMore(false)} />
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
