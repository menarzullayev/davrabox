import { useEffect, useState } from 'react';
import { t, type Key, type Lang } from '../i18n';
import { Alert, Tabs } from '../ui';
import type { CheckinClient } from './api';
import { CheckInPanel } from './CheckInPanel';
import type { HrAccess, HrClient, Notice } from './hrApi';
import { TeamBalancesView } from './BalancesViews';
import { ApprovalsView, HistoryView, RequestsView, TodayOverview } from './HrViews';

type Tab = 'checkin' | 'history' | 'requests' | 'team' | 'dashboard';
const LABEL: Record<Tab, Key> = { checkin: 'hrTabCheckin', history: 'hrTabHistory', requests: 'hrTabRequests', team: 'hrTabTeam', dashboard: 'hrTabDashboard' };

/** The tabs a person gets: employees check in and see their own days and requests; managers decide; administrators see today. */
export function tabsFor(a: HrAccess): Tab[] {
  return [...(a.isEmployee ? (['checkin', 'history', 'requests'] as const) : []), ...(a.isManager || a.isAdmin ? (['team'] as const) : []), ...(a.isAdmin ? (['dashboard'] as const) : [])];
}

/** Unclosed-day reminders: shown until the person dismisses them. */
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
          {t(lang, 'hrNoticeUnclosed').replace('{day}', n.day)}
        </Alert>
      ))}
    </>
  );
}

/** The HR (attendance) tab of the app: /app/attendance. `access` comes from the API (the database's role), never from the token. */
export function HrPage({ lang, access, hr, checkin }: { lang: Lang; access: HrAccess | null; hr: HrClient; checkin: CheckinClient }) {
  const tabs = access ? tabsFor(access) : [];
  const [tab, setTab] = useState<Tab | null>(null);
  const current = tab && tabs.includes(tab) ? tab : tabs[0];
  const panel = (id: Tab) =>
    id === 'checkin' ? <CheckInPanel client={checkin} lang={lang} /> : id === 'history' ? <HistoryView client={hr} lang={lang} /> : id === 'requests' ? <RequestsView client={hr} lang={lang} /> : id === 'team' ? (
      <div className="adm-stack">
        <ApprovalsView client={hr} lang={lang} />
        <TeamBalancesView client={hr} lang={lang} />
        {access?.isManager && <TodayOverview client={hr} lang={lang} />}
      </div>
    ) : <TodayOverview client={hr} lang={lang} />;
  return (
    <main id="hm-main" className="home hm-main" tabIndex={-1} data-testid="attendance-page">
      <h1 className="sec-title">{t(lang, 'hrTitle')}</h1>
      {access === null ? (
        <p className="muted" role="status">{t(lang, 'hrLoading')}</p>
      ) : !current ? (
        <p className="muted">{t(lang, 'hrNoAccess')}</p>
      ) : (
        <>
          {access.isEmployee && <Notices client={hr} lang={lang} />}
          <Tabs label={t(lang, 'hrSections')} value={current} onChange={(id) => setTab(id as Tab)} tabs={tabs.map((id) => ({ id, label: t(lang, LABEL[id]), panel: current === id ? panel(id) : null }))} />
        </>
      )}
    </main>
  );
}
