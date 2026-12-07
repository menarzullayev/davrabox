import type { ReactNode } from 'react';
import type { Lang } from '../i18n';
import { IconCamera, IconSettings, IconSun, IconUser } from '../ui';
import { tx } from '../home/text';
import { onLinkClick, pathFor } from '../shell/nav';

export type SettingsTab = 'profile' | 'settings' | 'devices' | 'appearance';

const TABS = [
  { id: 'profile', label: 'stTabProfile', Icon: IconUser },
  { id: 'settings', label: 'stTabMeeting', Icon: IconSettings },
  { id: 'devices', label: 'stTabDevices', Icon: IconCamera },
  { id: 'appearance', label: 'stTabLook', Icon: IconSun },
] as const;

/**
 * The shared head of Settings: one title and four tabs (Profile, Meeting, Devices, Appearance). The tabs are links, so each
 * one keeps its own address (/app/profile, /app/settings, /app/devices, /app/appearance) and Back and shared links work.
 * Same markup as the Library head (lb-*), so both look and behave alike.
 */
export function SettingsHead({ lang, tab, lead, aside }: { lang: Lang; tab: SettingsTab; lead?: ReactNode; aside?: ReactNode }) {
  return (
    <header className="pg-head lb-head">
      <div className="lb-head__top">
        <div className="lb-head__text">
          <h1 className="pg-title">{tx(lang, 'stTitle')}</h1>
          {lead ? <p className="pg-lead">{lead}</p> : null}
        </div>
        {aside ? <div className="lb-head__action">{aside}</div> : null}
      </div>
      <nav className="lb-tabs" aria-label={tx(lang, 'stTabs')}>
        {TABS.map(({ id, label, Icon }) => (
          <a key={id} className="lb-tab" href={pathFor(id)} aria-current={tab === id ? 'page' : undefined} data-testid={`st-tab-${id}`} onClick={(e) => onLinkClick(e, pathFor(id))}>
            <Icon size={18} />
            <span>{tx(lang, label)}</span>
          </a>
        ))}
      </nav>
    </header>
  );
}
