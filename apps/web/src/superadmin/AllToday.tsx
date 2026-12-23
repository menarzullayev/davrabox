import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, type PlatformToday } from '../api';
import { ArrivedRing, COUNTS, day } from '../attendance/HrViews';
import type { Counts, TodayListKey, TodayView } from '../attendance/hrApi';
import { TodayPeople } from '../attendance/TodayPeople';
import { t, type Lang } from '../i18n';
import { Alert, Button, EmptyState, LoadingState, Select } from '../ui';

const LISTS: TodayListKey[] = ['present', 'late', 'absent', 'remote', 'notArrived'];

/** Several organisations' overviews as one; with more than one, each person's line starts with their organisation. */
export function mergeToday(date: string, items: PlatformToday['items'], naming: boolean): TodayView {
  const totals: Counts = { expected: 0, present: 0, late: 0, absent: 0, onAbsence: 0, remote: 0 };
  const lists: TodayView['lists'] = { present: [], late: [], absent: [], remote: [], notArrived: [] };
  for (const o of items) {
    for (const k of Object.keys(totals) as Array<keyof Counts>) totals[k] += o.totals[k];
    for (const l of LISTS) lists[l].push(...o.lists[l].map((p) => (naming ? { ...p, department: p.department ? `${o.name}, ${p.department}` : o.name } : p)));
  }
  return { date, totals, departments: [], lists };
}

/** Today's attendance of every organisation, for the platform administrator: all together or one chosen organisation. */
export function AllToday({ lang, getToken, onManage }: { lang: Lang; getToken: () => Promise<string>; onManage: (o: { slug: string; name: string }) => void }) {
  const [org, setOrg] = useState('');
  const q = useQuery({ queryKey: ['platform', 'today'], queryFn: async () => api.platformToday(await getToken()), retry: false });
  const items = useMemo(() => (q.data?.items ?? []).filter((o) => !org || o.slug === org), [q.data, org]);
  const v = useMemo(() => mergeToday(q.data?.date ?? '', items, !org), [q.data, items, org]);
  if (q.isPending) return <LoadingState label={t(lang, 'saLoading')} />;
  if (q.isError) {
    return (
      <Alert tone="danger" title={t(lang, 'saTodayFailed')}>
        <Button onClick={() => void q.refetch()}>{t(lang, 'saRetry')}</Button>
      </Alert>
    );
  }
  if (q.data.items.length === 0) return <EmptyState title={t(lang, 'saEmpty')} />;
  return (
    <section className="hr-view sa-today" aria-label={t(lang, 'saTabToday')} data-testid="sa-today">
      <div className="sa-today__bar">
        <Select label={t(lang, 'saColName')} value={org} onChange={(e) => setOrg(e.target.value)} data-testid="sa-today-org">
          <option value="">{t(lang, 'shOrgAll')}</option>
          {q.data.items.map((o) => (
            <option key={o.slug} value={o.slug}>
              {o.name}
            </option>
          ))}
        </Select>
        <p className="muted">{day(q.data.date, lang)}</p>
        <Button onClick={() => void q.refetch()} loading={q.isFetching}>{t(lang, 'hrRefresh')}</Button>
      </div>
      <div className="hr-today">
        <ArrivedRing arrived={v.totals.present} expected={v.totals.expected} lang={lang} />
        <dl className="hr-stats" data-testid="sa-today-totals">
          {COUNTS.filter(([k]) => k !== 'expected').map(([k, label]) => (
            <div key={k}>
              <dt>{t(lang, label)}</dt>
              <dd>{v.totals[k]}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="table-wrap">
        <table className="data sa-orgs" data-testid="sa-today-orgs">
          <thead>
            <tr>
              <th scope="col">{t(lang, 'saColName')}</th>
              <th scope="col">{t(lang, 'hrExpected')}</th>
              <th scope="col">{t(lang, 'hrPresent')}</th>
              <th scope="col">{t(lang, 'hrLate')}</th>
              <th scope="col">{t(lang, 'hrAbsent')}</th>
              <th scope="col">
                <span className="sa-sr">{t(lang, 'saManage')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((o) => (
              <tr key={o.slug}>
                <td className="sa__name">{o.name}</td>
                <td data-label={t(lang, 'hrExpected')}>{o.totals.expected}</td>
                <td data-label={t(lang, 'hrPresent')}>{o.totals.present}</td>
                <td data-label={t(lang, 'hrLate')}>{o.totals.late}</td>
                <td data-label={t(lang, 'hrAbsent')}>{o.totals.absent}</td>
                <td className="sa__open">
                  <Button size="sm" onClick={() => onManage(o)} aria-label={`${t(lang, 'saManage')}: ${o.name}`}>
                    {t(lang, 'saManage')}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <TodayPeople v={v} lang={lang} />
    </section>
  );
}
