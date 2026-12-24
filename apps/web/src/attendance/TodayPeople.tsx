import { useMemo, useState, type ReactNode } from 'react';
import { t, type Key, type Lang } from '../i18n';
import { Badge, Button, EmptyState, IconUsers, IconX, Segmented, TextField, type Tone } from '../ui';
import { timeText } from '../ui/dates';
import { Panel } from './Board';
import type { Person, TodayView } from './hrApi';

const TZ = 'Asia/Tashkent';
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''));
const hhmm = (iso: string, lang: Lang) => timeText(lang, new Date(iso), { timeZone: TZ });
const minutes = (n: number, lang: Lang) => (n >= 60 ? fill(t(lang, 'hrHM'), { h: Math.floor(n / 60), m: n % 60 }) : fill(t(lang, 'hrMin'), { n }));

/** Rows shown at first, and added by "Show more". */
export const PAGE = 50;

type State = 'onTime' | 'late' | 'absent' | 'waiting' | 'away';
const STATE: Record<State, { key: Key; tone: Tone }> = {
  onTime: { key: 'hrStPresent', tone: 'success' },
  late: { key: 'hrStLate', tone: 'warning' },
  absent: { key: 'hrStAbsent', tone: 'danger' },
  waiting: { key: 'hrWaiting', tone: 'neutral' },
  away: { key: 'hrOnAbsence', tone: 'accent' },
};
export type Filter = 'all' | 'present' | 'late' | 'waiting' | 'absent' | 'onAbsence' | 'remote';
const FILTERS: Array<{ id: Filter; label: Key }> = [
  { id: 'all', label: 'hrAll' },
  { id: 'present', label: 'hrPresent' },
  { id: 'late', label: 'hrLate' },
  { id: 'waiting', label: 'hrWaiting' },
  { id: 'absent', label: 'hrAbsent' },
  { id: 'onAbsence', label: 'hrOnAbsence' },
  { id: 'remote', label: 'hrRemote' },
];
export interface Row extends Person {
  state: State;
  remote: boolean;
  org?: string;
}

/** Lower-case, without the Uzbek apostrophes, so "Bo‘lim", "Bo'lim" and "bolim" all match. */
export const norm = (s: string) => s.toLocaleLowerCase().replace(/[‘’ʻʼ'`]/g, '');
export function matches(p: Pick<Row, 'name' | 'department' | 'org'>, q: string): boolean {
  const n = norm(q.trim());
  return !n || norm(p.name).includes(n) || norm(p.department ?? '').includes(n) || norm(p.org ?? '').includes(n);
}

/** Everybody the overview knows about today, once each, with where they stand. */
export function rowsOf(lists: TodayView['lists'], org?: string): Row[] {
  const absent = new Set(lists.absent.map((p) => p.employeeId));
  const remote = new Set(lists.remote.map((p) => p.employeeId));
  const out = new Map<string, Row>();
  const add = (p: Person, state: State) => void (out.has(p.employeeId) || out.set(p.employeeId, { ...p, state, remote: remote.has(p.employeeId), org }));
  for (const p of [...lists.present, ...lists.late, ...lists.remote]) add(p, p.lateMinutes > 0 ? 'late' : 'onTime');
  for (const p of [...lists.notArrived, ...lists.absent]) add(p, absent.has(p.employeeId) ? 'absent' : 'waiting');
  for (const p of lists.onAbsence ?? []) add(p, 'away');
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}
const IN: Record<Filter, (r: Row) => boolean> = {
  all: () => true,
  present: (r) => r.state === 'onTime' || r.state === 'late',
  late: (r) => r.state === 'late',
  waiting: (r) => r.state === 'waiting',
  absent: (r) => r.state === 'absent',
  onAbsence: (r) => r.state === 'away',
  remote: (r) => r.remote,
};

function sourceText(p: Person, lang: Lang): string {
  const s = p.source;
  if (!s) return '–';
  if (s.kind === 'kiosk') return fill(t(lang, 'hrViaKiosk'), { name: s.name ?? '' });
  if (s.kind === 'zone') return fill(t(lang, 'hrViaZone'), { name: s.name ?? '' });
  if (s.kind === 'remote') return t(lang, 'hrRemote');
  return t(lang, 'hrViaCorrection');
}

/** The people behind the numbers: one table with a filter by state, a search, and the department picked above. */
export function TodayPeople({ rows, lang, department, onClearDepartment, orgs, tools }: { rows: Row[]; lang: Lang; department?: { id: string | null; name: string } | null; onClearDepartment?: () => void; orgs?: boolean; tools?: ReactNode }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [max, setMax] = useState(PAGE);
  const mine = useMemo(() => (department ? rows.filter((r) => r.departmentId === department.id) : rows), [rows, department]);
  const shown = useMemo(() => mine.filter((r) => IN[filter](r) && matches(r, q)), [mine, filter, q]);
  return (
    <Panel
      title={t(lang, 'hrPeople')}
      icon={<IconUsers size={20} />}
      testId="hr-people"
      tools={<>{tools}<TextField type="search" label={t(lang, 'hrSearchPeople')} placeholder={t(lang, 'hrSearchPeople')} value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" /></>}
    >
      <div className="board__bar">
        <Segmented
          label={t(lang, 'hrPeople')}
          mode="pressed"
          variant="pill"
          className="board-filter"
          value={filter}
          onChange={(v) => {
            setFilter(v);
            setMax(PAGE);
          }}
          options={FILTERS.map((f) => ({ id: f.id, label: t(lang, f.label), count: mine.filter(IN[f.id]).length }))}
        />
        {department ? (
          <Button size="sm" variant="secondary" icon={<IconX size={16} />} onClick={onClearDepartment} data-testid="hr-department-clear">
            {department.name}
          </Button>
        ) : null}
      </div>
      {shown.length === 0 ? (
        <div role="status">
          <EmptyState compact title={t(lang, q.trim() ? 'hrNoMatch' : 'hrNobody')} />
        </div>
      ) : (
        <div className="hr-scroll">
          <table className="data board-table">
            <thead>
              <tr>
                <th scope="col" className="board-table__n">#</th>
                <th scope="col">{t(lang, 'hrRecEmployee')}</th>
                {orgs ? <th scope="col">{t(lang, 'shOrg')}</th> : null}
                <th scope="col">{t(lang, 'hrDepartment')}</th>
                <th scope="col">{t(lang, 'hrStart')}</th>
                <th scope="col">{t(lang, 'hrColIn')}</th>
                <th scope="col">{t(lang, 'hrColLate')}</th>
                <th scope="col">{t(lang, 'hrRecPlace')}</th>
                <th scope="col">{t(lang, 'hrColStatus')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, max).map((r, i) => (
                <tr key={r.employeeId} data-testid="hr-person">
                  <td className="board-table__n">{i + 1}</td>
                  <th scope="row">{r.name}</th>
                  {orgs ? <td data-label={t(lang, 'shOrg')}>{r.org}</td> : null}
                  <td data-label={t(lang, 'hrDepartment')}>{r.department ?? t(lang, 'hrNoDepartment')}</td>
                  <td data-label={t(lang, 'hrStart')}>{r.expectedAt ? hhmm(r.expectedAt, lang) : '–'}</td>
                  <td data-label={t(lang, 'hrColIn')}>{r.firstIn ? <strong>{hhmm(r.firstIn, lang)}</strong> : '–'}</td>
                  <td data-label={t(lang, 'hrColLate')}>{r.lateMinutes > 0 ? minutes(r.lateMinutes, lang) : '–'}</td>
                  <td data-label={t(lang, 'hrRecPlace')}>{sourceText(r, lang)}</td>
                  <td data-label={t(lang, 'hrColStatus')}>
                    <Badge tone={STATE[r.state].tone} dot>{t(lang, STATE[r.state].key)}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {shown.length > max ? (
        <div className="board__more">
          <span className="muted">{fill(t(lang, 'hrShown'), { m: max, n: shown.length })}</span>
          <Button size="sm" variant="secondary" onClick={() => setMax((n) => n + PAGE)}>{t(lang, 'hrRecMore')}</Button>
        </div>
      ) : null}
    </Panel>
  );
}
