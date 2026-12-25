import { useCallback, useEffect, useState } from 'react';
import { PageHead } from '../pages/PageHead';
import { settingsBack } from './settings-back';
import { t, type Lang } from '../i18n';
import { Tabs } from '../ui';
import { OrgSettings } from '../settings/OrgSettings';
import type { SettingsApi } from '../settings/MySettings';
import { guardLeaving } from '../shell/nav';
import { Policies } from './Policies';
import { ConfirmDialog } from './ui';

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
 * Only the open tab is mounted: switching away from unsaved changes asks first instead of dropping them silently.
 */
export function AdminSettings({ lang, api, tab, onTab }: { lang: Lang; api: SettingsApi; tab: SettingsTab; onTab: (t: SettingsTab) => void }) {
  const [dirtyPol, setDirtyPol] = useState(false);
  const [dirtyOrg, setDirtyOrg] = useState(false);
  // What waits for the answer about unsaved changes: another tab, or another page of the application.
  const [pending, setPending] = useState<(() => void) | null>(null);
  const onDirtyPol = useCallback((d: boolean) => setDirtyPol(d), []);
  const onDirtyOrg = useCallback((d: boolean) => setDirtyOrg(d), []);
  const switchTo = (next: SettingsTab) => {
    if (next === tab) return;
    if (dirty) setPending(() => () => onTab(next));
    else onTab(next);
  };
  const dirty = dirtyPol || dirtyOrg;
  useEffect(() => {
    if (!dirty) return;
    return guardLeaving((go) => {
      setPending(() => go);
      return true;
    });
  }, [dirty]);
  const org = (only: Parameters<typeof OrgSettings>[0]['only']) => <OrgSettings lang={lang} api={api} only={only} embedded onDirty={onDirtyOrg} />;
  const panel = (id: SettingsTab) => {
    switch (id) {
      case 'meeting':
        return org(['scheduling', 'meeting']);
      case 'security':
        return (
          <div className="adm-stack">
            <Policies part="security" onDirty={onDirtyPol} />
            {org(['security', 'organization'])}
          </div>
        );
      case 'recording':
        return org(['recording']);
      case 'notifications':
        return org(['notifications']);
      case 'appearance':
        return (
          <div className="adm-stack">
            <Policies part="appearance" onDirty={onDirtyPol} />
            {org(['appearance'])}
          </div>
        );
    }
  };
  return (
    <section aria-labelledby="sec-settings" className="adm-settings" data-testid="admin-settings">
      <PageHead title={t(lang, 'shOrgSettings')} titleId="sec-settings" back={settingsBack(lang)} lead={t(lang, 'admSettingsLead')} />
      <Tabs
        label={t(lang, 'admSettings')}
        value={tab}
        onChange={(id) => switchTo(id as SettingsTab)}
        tabs={SETTINGS_TABS.map((id) => ({ id, label: t(lang, TAB_LABEL[id]), panel: tab === id ? panel(id) : null }))}
      />
      {pending && (
        <ConfirmDialog
          title={t(lang, 'admPolUnsaved')}
          message={t(lang, 'admSetLeaveBody')}
          confirmLabel={t(lang, 'admSetLeaveGo')}
          danger
          busy={false}
          error={null}
          onConfirm={() => {
            const go = pending;
            setPending(null);
            setDirtyPol(false);
            setDirtyOrg(false);
            go();
          }}
          onCancel={() => setPending(null)}
        />
      )}
    </section>
  );
}
