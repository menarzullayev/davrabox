import { useMemo, useState } from 'react';
import { freshToken } from '../auth';
import { t, type Lang } from '../i18n';
import { Attendance } from './Attendance';
import { createAdminClient, type AdminClient } from './client';
import { Departments } from './Departments';
import { AdminCtx, makeReport } from './ui';
import { Users } from './Users';
import './admin.css';

/** The administrator's part of HR (/hr/people, /hr/departments, /hr/settings), loaded on demand. The API checks the role again. */
export function HrAdmin({ lang, section, tab, onTab, me, client: injected }: { lang: Lang; section: 'people' | 'departments' | 'settings'; tab: string; onTab: (tab: string) => void; me?: string; client?: AdminClient }) {
  const [forbidden, setForbidden] = useState(false);
  const client = useMemo(() => injected ?? createAdminClient(freshToken), [injected]);
  const report = useMemo(() => makeReport(() => setForbidden(true), () => client.overview()), [client]);
  const ctx = useMemo(() => ({ client, lang, report, me: me?.toLowerCase() }), [client, lang, report, me]);
  if (forbidden) {
    return (
      <section className="noaccess" data-testid="admin-no-access">
        <h2 className="sec-title" role="alert">{t(lang, 'admNoAccessTitle')}</h2>
        <p>{t(lang, 'admNoAccessBody')}</p>
      </section>
    );
  }
  return (
    <AdminCtx.Provider value={ctx}>
      <div className="adm adm--embedded hr-admin">
        <div className="adm-content">{section === 'people' ? <Users /> : section === 'departments' ? <Departments /> : <Attendance tab={tab} onTab={onTab} />}</div>
      </div>
    </AdminCtx.Provider>
  );
}
