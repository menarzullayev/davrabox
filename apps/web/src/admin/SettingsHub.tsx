import { PageHead } from '../pages/PageHead';
import { Panel } from '../attendance/Board';
import { t, type Key, type Lang } from '../i18n';
import { adminPath, hrPath } from '../routes';
import { onLinkClick } from '../shell/nav';
import { IconCalendar, IconCamera, IconCheckCircle, IconChevronRight, IconClock, IconFile, IconLink, IconLock, IconMail, IconPaperclip, IconRefresh, IconSettings, IconShieldCheck, IconUsers, IconMonitor, IconPin, IconRecord, type IconComponent } from '../ui';
import { pt, type PanelKey } from './i18n-panel';

interface Item {
  id: string;
  /** A name the page itself has, or one of this page's own. */
  name: Key | { own: PanelKey };
  hint: PanelKey;
  icon: IconComponent;
  href: string;
}
const att = (tab: string, name: Key, hint: PanelKey, icon: IconComponent): Item => ({ id: tab, name, hint, icon, href: hrPath('settings', tab) });
const org = (tab: string, name: Key, hint: PanelKey, icon: IconComponent): Item => ({ id: tab, name, hint, icon, href: adminPath('settings', tab) });

/** Every setting of the organisation, in the order a new organisation needs them; each opens its own page (owner request 2026-12-25). */
export const SETTINGS_INDEX: ReadonlyArray<{ title: PanelKey; items: Item[] }> = [
  {
    title: 'groupAttendance',
    items: [
      att('schedules', 'attTabSchedules', 'schedules', IconClock),
      att('zones', 'attTabZones', 'zones', IconPin),
      att('kiosks', 'attTabKiosks', 'kiosks', IconMonitor),
      att('employees', 'attTabEmployees', 'employees', IconUsers),
      { id: 'shifts', name: 'roTabSetup', hint: 'shifts', icon: IconRefresh, href: hrPath('shifts') },
      att('absence', 'attTabAbsence', 'absence', IconCalendar),
      att('balances', 'balTabBalances', 'balances', IconCalendar),
      att('managers', 'attTabManagers', 'managers', IconCheckCircle),
      att('settings', 'attTabSettings', 'face', IconCamera),
    ],
  },
  {
    title: 'groupMeetings',
    items: [
      org('meeting', 'admTabMeeting', 'meeting', IconCamera),
      org('security', 'admTabSecurity', 'security', IconShieldCheck),
      org('recording', 'admTabRecording', 'recording', IconRecord),
      org('notifications', 'admTabNotify', 'notifications', IconMail),
      org('appearance', 'admTabLook', 'appearance', IconSettings),
    ],
  },
  {
    title: 'groupStaff',
    items: [
      { id: 'letterhead', name: { own: 'letterhead' }, hint: 'letterheadHint', icon: IconFile, href: `${hrPath('orders')}#templates` },
      { id: 'required-docs', name: { own: 'requiredDocs' }, hint: 'requiredDocsHint', icon: IconPaperclip, href: `${hrPath('files')}#required` },
    ],
  },
  {
    title: 'groupSystem',
    items: [
      { id: 'audit', name: 'admAudit', hint: 'audit', icon: IconShieldCheck, href: adminPath('audit') },
      { id: 'integrations', name: 'admIntegrations', hint: 'integrations', icon: IconLink, href: adminPath('integrations') },
      { id: 'encryption', name: 'admEncryption', hint: 'encryption', icon: IconLock, href: adminPath('encryption') },
    ],
  },
];

export function SettingsHub({ lang }: { lang: Lang }) {
  return (
    <section aria-labelledby="sec-settings" className="adm-stack" data-testid="settings-hub">
      <PageHead title={t(lang, 'shSettings')} titleId="sec-settings" lead={pt(lang, 'settingsLead')} />
      {SETTINGS_INDEX.map((g) => (
        <Panel key={g.title} title={pt(lang, g.title)}>
          <ul className="set-index">
            {g.items.map(({ id, name, hint, icon: Icon, href }) => (
              <li key={id}>
                <a href={href} onClick={(e) => onLinkClick(e, href)} data-testid={`set-${id}`}>
                  <Icon size={20} />
                  <span className="set-index__text">
                    <strong>{typeof name === 'string' ? t(lang, name) : pt(lang, name.own)}</strong>
                    <span>{pt(lang, hint)}</span>
                  </span>
                  <IconChevronRight size={18} />
                </a>
              </li>
            ))}
          </ul>
        </Panel>
      ))}
    </section>
  );
}
