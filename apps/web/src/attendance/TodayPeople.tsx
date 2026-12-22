import { useId, useMemo, useState } from 'react';
import { t, type Key, type Lang } from '../i18n';
import { Badge, TextField } from '../ui';
import { timeText } from '../ui/dates';
import type { Person, TodayListKey, TodayView } from './hrApi';

const TZ = 'Asia/Tashkent';
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''));
const hhmm = (iso: string, lang: Lang) => timeText(lang, new Date(iso), { timeZone: TZ });
const minutes = (n: number, lang: Lang) => (n >= 60 ? fill(t(lang, 'hrHM'), { h: Math.floor(n / 60), m: n % 60 }) : fill(t(lang, 'hrMin'), { n }));

/** The groups of the overview, in the order an administrator reads them. "At work now" is open; the others start closed. */
export const GROUPS: Array<{ key: TodayListKey; label: Key }> = [
  { key: 'atWork', label: 'hrListAtWork' },
  { key: 'late', label: 'hrLate' },
  { key: 'notArrived', label: 'hrListNotArrived' },
  { key: 'left', label: 'hrListLeft' },
  { key: 'remote', label: 'hrRemote' },
  { key: 'unclosed', label: 'hrUnclosed' },
];
/** A search field appears once a list is longer than this. */
export const SEARCH_FROM = 8;

/** Lower-case, without the Uzbek apostrophes, so "Bo‘lim", "Bo'lim" and "bolim" all match. */
const norm = (s: string) => s.toLocaleLowerCase().replace(/[‘’ʻʼ'`]/g, '');
export function matches(p: Person, q: string): boolean {
  const n = norm(q.trim());
  return !n || norm(p.name).includes(n) || norm(p.department ?? '').includes(n);
}

function sourceText(p: Person, lang: Lang): string | null {
  const s = p.source;
  if (!s) return null;
  if (s.kind === 'kiosk') return fill(t(lang, 'hrViaKiosk'), { name: s.name ?? '' });
  if (s.kind === 'zone') return fill(t(lang, 'hrViaZone'), { name: s.name ?? '' });
  if (s.kind === 'remote') return t(lang, 'hrRemote');
  return t(lang, 'hrViaCorrection');
}

function Row({ p, lang, group, absent }: { p: Person; lang: Lang; group: TodayListKey; absent: boolean }) {
  const src = sourceText(p, lang);
  return (
    <li className="hr-person" data-testid="hr-person">
      <span className="hr-person__name">{p.name}</span>
      <span className="hr-person__meta">
        <span>
          <span className="dx-sr-only">{t(lang, 'hrDepartment')}: </span>
          {p.department ?? t(lang, 'hrNoDepartment')}
        </span>
        {p.firstIn ? <span>{fill(t(lang, 'hrCameAt'), { t: hhmm(p.firstIn, lang) })}</span> : null}
        {p.lastOut && group !== 'atWork' ? <span>{fill(t(lang, 'hrLeftAt'), { t: hhmm(p.lastOut, lang) })}</span> : null}
        {!p.firstIn && p.expectedAt ? <span>{fill(t(lang, 'hrStartsAt'), { t: hhmm(p.expectedAt, lang) })}</span> : null}
        {src ? <span>{src}</span> : null}
      </span>
      {p.lateMinutes > 0 || absent ? (
        <span className="hr-person__badges">
          {p.lateMinutes > 0 ? <Badge tone="warning">{fill(t(lang, 'hrLateBy'), { d: minutes(p.lateMinutes, lang) })}</Badge> : null}
          {absent ? <Badge tone="danger">{t(lang, 'hrAbsent')}</Badge> : null}
        </span>
      ) : null}
    </li>
  );
}

/** One group: a native disclosure with the count in its title; long lists get a search field (name or department). */
function Group({ label, people, total, lang, group, open, absentIds }: { label: string; people: Person[]; total: number; lang: Lang; group: TodayListKey; open: boolean; absentIds: Set<string> }) {
  const [q, setQ] = useState('');
  const searchId = useId();
  const shown = useMemo(() => people.filter((p) => matches(p, q)), [people, q]);
  return (
    <details className="hr-group" open={open || undefined} data-testid={`hr-group-${group}`}>
      <summary>
        <span>{label}</span> <span className="hr-group__n">{total}</span>
      </summary>
      <div className="hr-group__body">
        {people.length === 0 ? (
          <p className="muted">{t(lang, 'hrNobody')}</p>
        ) : (
          <>
            {people.length > SEARCH_FROM ? (
              <TextField id={searchId} type="search" label={t(lang, 'hrSearchPeople')} value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
            ) : null}
            {people.length < total ? <p className="muted">{fill(t(lang, 'hrShown'), { m: people.length, n: total })}</p> : null}
            {shown.length === 0 ? (
              <p className="muted" role="status">{t(lang, 'hrNoMatch')}</p>
            ) : (
              <ul className="hr-people" aria-label={label}>
                {shown.map((p) => <Row key={p.employeeId} p={p} lang={lang} group={group} absent={group === 'notArrived' && absentIds.has(p.employeeId)} />)}
              </ul>
            )}
          </>
        )}
      </div>
    </details>
  );
}

/** How many people a group has, even when the list was capped by the server: the totals for the counted ones, the list otherwise. */
function totalOf(v: TodayView, key: TodayListKey, list: Person[]): number {
  const counted: Partial<Record<TodayListKey, number>> = { late: v.totals.late, remote: v.totals.remote, unclosed: v.totals.unclosed };
  return Math.max(list.length, counted[key] ?? 0);
}

/** The people behind the overview's numbers: who is at work now, who was late, who has not arrived yet, who has left. */
export function TodayPeople({ v, lang }: { v: TodayView; lang: Lang }) {
  const absentIds = useMemo(() => new Set(v.lists.absent.map((p) => p.employeeId)), [v]);
  return (
    <div className="hr-groups">
      {GROUPS.map(({ key, label }) => {
        // An older API sends only the counted lists: fall back to them so nothing disappears.
        const list = v.lists[key] ?? (key === 'notArrived' ? v.lists.absent : key === 'atWork' ? v.lists.present : []);
        return <Group key={key} label={t(lang, label)} people={list} total={totalOf(v, key, list)} lang={lang} group={key} open={key === 'atWork'} absentIds={absentIds} />;
      })}
    </div>
  );
}
