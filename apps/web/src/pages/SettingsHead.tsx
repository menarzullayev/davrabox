import type { ReactNode } from 'react';
import type { Lang } from '../i18n';
import { tx } from '../home/text';
import { pathFor } from '../shell/nav';
import { PageHead } from './PageHead';

export type SettingsTab = 'profile' | 'settings' | 'devices' | 'appearance';

const TABS = [
  { id: 'profile', label: 'stTabProfile' },
  { id: 'settings', label: 'stTabMeeting' },
  { id: 'devices', label: 'stTabDevices' },
  { id: 'appearance', label: 'stTabLook' },
] as const;

/**
 * The shared head of Settings: one title and four tabs (Profile, Meeting, Devices, Appearance). The tabs are links, so each
 * one keeps its own address (/profile, /settings, /devices, /appearance) and Back and shared links work.
 */
export function SettingsHead({ lang, tab, lead, aside }: { lang: Lang; tab: SettingsTab; lead?: ReactNode; aside?: ReactNode }) {
  return (
    <PageHead
      title={tx(lang, 'stTitle')}
      lead={lead}
      actions={aside}
      tabs={{ label: tx(lang, 'stTabs'), current: tab, items: TABS.map(({ id, label }) => ({ id, label: tx(lang, label), href: pathFor(id), testId: `st-tab-${id}` })) }}
    />
  );
}
