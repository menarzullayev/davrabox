import { t, type Lang } from '../i18n';
import { Tabs } from '../ui';
import { OrgSettings } from '../settings/OrgSettings';
import type { SettingsApi } from '../settings/MySettings';
import { Policies } from './Policies';

export const SETTINGS_TABS = ['meeting', 'security', 'recording', 'notifications', 'appearance'] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

const TAB_LABEL = {
  meeting: 'admTabMeeting',
  security: 'admTabSecurity',
  recording: 'admTabRecording',
  notifications: 'admTabNotify',
  appearance: 'admTabLook',
} as const;

/**
 * One Settings page with tabs (owner request 2026-12-17: "like Zoom"), instead of separate "Policies" and "Meeting settings"
 * pages that both held the passcode and waiting-room rules. Each tab shows the organisation defaults of its groups with the
 * lock beside every row; the Security tab starts with the mandatory rules, the Appearance tab is the allowed styles.
 */
export function AdminSettings({ lang, api, tab, onTab }: { lang: Lang; api: SettingsApi; tab: SettingsTab; onTab: (t: SettingsTab) => void }) {
  const panel = (id: SettingsTab) => {
    switch (id) {
      case 'meeting':
        return <OrgSettings lang={lang} api={api} only={['scheduling', 'meeting']} embedded />;
      case 'security':
        return (
          <div className="adm-stack">
            <Policies part="security" />
            <OrgSettings lang={lang} api={api} only={['security', 'organization']} embedded />
          </div>
        );
      case 'recording':
        return <OrgSettings lang={lang} api={api} only={['recording']} embedded />;
      case 'notifications':
        return <OrgSettings lang={lang} api={api} only={['notifications']} embedded />;
      case 'appearance':
        return (
          <div className="adm-stack">
            <Policies part="appearance" />
            <OrgSettings lang={lang} api={api} only={['appearance']} embedded />
          </div>
        );
    }
  };
  return (
    <section aria-labelledby="sec-settings" className="adm-settings" data-testid="admin-settings">
      <h2 id="sec-settings" className="sec-title">{t(lang, 'admSettings')}</h2>
      <p className="muted sec-lead">{t(lang, 'admSettingsLead')}</p>
      <Tabs
        label={t(lang, 'admSettings')}
        value={tab}
        onChange={(id) => onTab(id as SettingsTab)}
        tabs={SETTINGS_TABS.map((id) => ({ id, label: t(lang, TAB_LABEL[id]), panel: tab === id ? panel(id) : null }))}
      />
    </section>
  );
}
